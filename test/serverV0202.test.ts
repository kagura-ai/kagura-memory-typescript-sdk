/**
 * memory-cloud v0.202.0: what reaches this SDK (#178).
 *
 * - MCP `recall` takes `verbosity: "minimal"` (memory-cloud#3155): compact
 *   rows without `score`, `importance`, `created_at` and `updated_at`; the
 *   reply keeps `confidence` as `{level}` only and leaves out the
 *   `context_*` fields, `related_tags` and `hint`; `user_facts` rows come
 *   without content.
 * - `recall`'s `max_chars` takes 2,000-100,000; every other tool keeps
 *   10,000. `verbosity: "full"` under 10,000 is a `validation_error`.
 *
 * Both need v0.202.0: an older server refuses them (`validation_error`).
 */

import { describe, expect, it } from "vitest";

import type {
  RecallConfidence,
  RecallResponse,
  RecallResult,
  RecallVerbosity,
} from "../src/index.js";
import {
  MAX_CHARS_MAX,
  MAX_CHARS_MIN,
  RECALL_MAX_CHARS_MIN,
  validateMaxChars,
} from "../src/responseBudget.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000002";
const AGENT = "c0ffee00-0000-4000-8000-0000000000a1";
const MEM_A = "c0ffee00-0000-4000-8000-00000000000a";
const MEM_B = "c0ffee00-0000-4000-8000-00000000000b";
const MEM_C = "c0ffee00-0000-4000-8000-00000000000c";

/**
 * A minimal reply as memory-cloud v0.202.0's `_recall_envelope` builds it
 * (`utils/recall_projection.py::_minimal_recall_item`): no score,
 * importance or timestamps on a row, `confidence` as its level only, no
 * `context_*`, `related_tags` or `hint`, `user_facts` rows without content.
 */
const MINIMAL_REPLY = {
  confidence: { level: "high" },
  status: "success",
  results: [
    {
      memory_id: MEM_A,
      summary: "Deploy runbook: build, migrate, roll out",
      summary_cut: true,
      content: "1. Build the image.",
      content_truncated: true,
      content_next_offset: 1500,
      type: "procedure",
      observed_at: "2026-11-01",
      observed_weekday: "Sun",
      superseded_by: MEM_B,
    },
    { memory_id: MEM_B, summary: "Older deploy runbook", type: "note" },
  ],
  count: 2,
  user_facts: [
    { memory_id: MEM_C, summary: "The user deploys on Fridays", type: "fact" },
  ],
  truncated: true,
};

function wired(reply: unknown = { status: "success", results: [], count: 0 }) {
  const server = new FakeServer();
  server.toolResults.recall = reply;
  server.toolResults.load_pinned = { status: "success", memories: [] };
  server.toolResults.load_guardrails = { status: "success", memories: [] };
  return { server, client: makeClient(server) };
}

describe("recall verbosity 'minimal' (v0.202.0)", () => {
  it("is a RecallVerbosity", () => {
    const values: RecallVerbosity[] = ["compact", "minimal", "full"];
    expect(values).toHaveLength(3);
  });

  it("sends verbosity 'minimal' with recall's own floor, max_chars 2,000", async () => {
    const { server, client } = wired(MINIMAL_REPLY);
    const reply: RecallResponse = await client.recall({
      contextId: CTX,
      query: "deploy",
      verbosity: "minimal",
      maxChars: 2_000,
    });
    expect(server.toolCallArgs()).toEqual({
      query: "deploy",
      k: 5,
      context_id: CTX,
      verbosity: "minimal",
      max_chars: 2_000,
    });
    expect(reply).toEqual(MINIMAL_REPLY);
  });

  it("types a minimal row and a level-only confidence", async () => {
    const { client } = wired(MINIMAL_REPLY);
    const reply = await client.recall({
      contextId: CTX,
      query: "deploy",
      verbosity: "minimal",
    });
    // Compiles only when the keys a minimal reply leaves out are optional.
    const row: RecallResult = {
      memory_id: MEM_B,
      summary: "Older deploy runbook",
      type: "note",
    };
    const confidence: RecallConfidence = { level: "high" };
    expect(reply.results[1]).toEqual(row);
    expect(reply.confidence).toEqual(confidence);
    for (const hit of reply.results) {
      expect(hit.score).toBeUndefined();
      expect(hit.importance).toBeUndefined();
      expect(hit.created_at).toBeUndefined();
    }
    expect(reply.context_id).toBeUndefined();
    expect(reply.related_tags).toBeUndefined();
    expect(reply.user_facts?.[0]).not.toHaveProperty("content");
  });

  it("refuses another verbosity in the server's words", async () => {
    const { server, client } = wired();
    await expect(
      client.recall({
        contextId: CTX,
        query: "deploy",
        verbosity: "verbose" as RecallVerbosity,
      }),
    ).rejects.toThrow(
      "verbosity must be 'compact', 'minimal' or 'full', got 'verbose'",
    );
    expect(server.requests).toHaveLength(0);
  });
});

describe("recall maxChars floor 2,000 (v0.202.0)", () => {
  it("is 2,000 for recall and 10,000 for the rest", () => {
    expect([RECALL_MAX_CHARS_MIN, MAX_CHARS_MIN, MAX_CHARS_MAX]).toEqual([
      2_000, 10_000, 100_000,
    ]);
  });

  it.each([2_000, 5_000, 9_999])(
    "sends maxChars %d without a verbosity",
    async (maxChars) => {
      const { server, client } = wired();
      await client.recall({ contextId: CTX, query: "deploy", maxChars });
      // The deployment default decides; the server refuses its own full.
      expect(server.toolCallArgs()).toEqual({
        query: "deploy",
        k: 5,
        context_id: CTX,
        max_chars: maxChars,
      });
    },
  );

  it("sends compact under 10,000", async () => {
    const { server, client } = wired();
    await client.recall({
      contextId: CTX,
      query: "deploy",
      verbosity: "compact",
      maxChars: 2_000,
    });
    expect(server.toolCallArgs()).toMatchObject({
      verbosity: "compact",
      max_chars: 2_000,
    });
  });

  it.each([1_999, 0, 100_001, true, "5000", 2_000.5])(
    "refuses maxChars %o before any request",
    async (maxChars) => {
      const { server, client } = wired();
      const bad = { maxChars } as unknown as { maxChars: number };
      await expect(
        client.recall({ contextId: CTX, query: "deploy", ...bad }),
      ).rejects.toThrow(
        /^maxChars must be an integer between 2000 and 100000, got /,
      );
      expect(server.requests).toHaveLength(0);
    },
  );

  it("refuses verbosity 'full' under 10,000 before any request", async () => {
    const { server, client } = wired();
    await expect(
      client.recall({
        contextId: CTX,
        query: "deploy",
        verbosity: "full",
        maxChars: 9_999,
      }),
    ).rejects.toThrow(
      `verbosity="full" needs maxChars of at least 10000; pass verbosity="compact" or "minimal" under it, or raise maxChars`,
    );
    expect(server.requests).toHaveLength(0);
  });

  it("sends verbosity 'full' at 10,000", async () => {
    const { server, client } = wired();
    await client.recall({
      contextId: CTX,
      query: "deploy",
      verbosity: "full",
      maxChars: 10_000,
    });
    expect(server.toolCallArgs()).toMatchObject({
      verbosity: "full",
      max_chars: 10_000,
    });
  });

  it("keeps 10,000 for every other budgeted call", async () => {
    const { server, client } = wired();
    const message =
      "maxChars must be an integer between 10000 and 100000, got 2000";
    expect(() => validateMaxChars(2_000)).toThrow(message);
    await expect(
      client.loadPinned({ contextId: CTX, maxChars: 2_000 }),
    ).rejects.toThrow(message);
    await expect(
      client.loadGuardrails({ contextId: CTX, maxChars: 2_000 }),
    ).rejects.toThrow(message);
    await expect(
      client.getAgentBootstrap({ agentId: AGENT, maxChars: 2_000 }),
    ).rejects.toThrow(message);
    await expect(
      client.reference({ contextId: CTX, memoryId: MEM_A, maxChars: 2_000 }),
    ).rejects.toThrow(message);
    await expect(
      client.listMatching({ contextId: CTX, maxChars: 2_000 }),
    ).rejects.toThrow(message);
    await expect(
      client.changesSince({
        contextId: CTX,
        since: "2026-11-01",
        maxChars: 2_000,
      }),
    ).rejects.toThrow(message);
    expect(server.requests).toHaveLength(0);
  });
});
