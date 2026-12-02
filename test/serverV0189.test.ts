/**
 * memory-cloud v0.189.0 (memory-cloud#3068): the user-fact mark.
 *
 * - Where a deployment marks memories that state something about the user
 *   (`USER_FACT_MARK_MODE=llm`, off by default), a `user_facts` row of a
 *   `recall` reply may carry any `type`, not only `fact`.
 * - While the mark is on, only the context owner or a workspace
 *   owner/admin may change `user_facts_lane`; an editor gets
 *   `permission_denied` with `required_role: "owner"`.
 * - The advisory write-lint code `user_fact_type` on `remember` and on each
 *   `remember_batch` item (in that item's own `lint`; the batch envelope is
 *   unchanged): passed through as sent.
 */

import { describe, expect, it } from "vitest";

import { runCli, type CliDeps } from "../src/cli/run.js";
import { KaguraPermissionError, type RecallResponse } from "../src/index.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const MEM_A = "aaaaaaaa-0000-4000-8000-000000000001";
const MEM_NOTE = "aaaaaaaa-0000-4000-8000-000000000002";

/** A v0.189.0 recall envelope whose lane returned a marked `note` row. */
const MARKED_REPLY = {
  status: "success",
  results: [
    {
      memory_id: MEM_A,
      summary: "How to carry heavy bags up the stairs",
      type: "note",
      importance: 0.5,
      score: 0.71,
      created_at: "2026-11-20T00:00:00Z",
      updated_at: null,
    },
  ],
  count: 1,
  user_facts: [
    {
      memory_id: MEM_NOTE,
      summary: "The user had knee surgery and avoids stairs for now",
      type: "note",
      importance: 0.6,
      score: 0.33,
      created_at: "2026-11-25T00:00:00Z",
      updated_at: null,
    },
  ],
  context_id: CTX,
  context_name: "dev",
};

/** The lint entry `services/write_lint.py` builds for a `note`. */
const USER_FACT_LINT = {
  code: "user_fact_type",
  hint:
    "summary opens with \"The user has\" but type is 'note'. What the user says about themself is " +
    "typed 'fact' (a condition, constraint or circumstance), 'preference' or 'event'. " +
    "update_memory(type=...) changes it.",
  subject: "note",
};

/** The MCP `update_search_config` refusal for an editor while the mark is on. */
const LANE_REFUSAL = {
  status: "error",
  error: "permission_denied",
  message:
    "Only the context owner or a workspace owner/admin can change user_facts_lane " +
    "while the deployment's user-fact mark is on",
  required_role: "owner",
  help:
    "Ask the context owner or a workspace owner/admin to change user_facts_lane. " +
    "Other search settings need only editor access.",
};

describe("user_facts rows of any type (v0.189.0)", () => {
  it("reads a user_facts row typed note, as sent", async () => {
    const server = new FakeServer();
    server.toolResults.recall = MARKED_REPLY;
    const reply: RecallResponse = await makeClient(server).recall({
      contextId: CTX,
      query: "carry bags upstairs",
    });
    expect(reply.user_facts).toEqual(MARKED_REPLY.user_facts);
    expect(reply.user_facts?.[0]?.type).toBe("note");
    expect(reply.count).toBe(1);
  });

  it("recall prints the marked row unchanged", async () => {
    const server = new FakeServer();
    server.toolResults.recall = MARKED_REPLY;
    const out: string[] = [];
    const deps = {
      write: (line: string) => void out.push(line),
      writeError: () => {},
      loadConfig: () => ({ api_key: "k", context_id: CTX }),
      makeClient: (o: Record<string, unknown>) => makeClient(server, o),
    } as unknown as CliDeps;
    expect(await runCli(["recall", "carry bags upstairs"], deps)).toBe(0);
    const printed = JSON.parse(out.join("\n")) as Record<string, unknown>;
    expect(printed.user_facts).toEqual(MARKED_REPLY.user_facts);
  });
});

describe("write lint user_fact_type (v0.189.0)", () => {
  it("remember returns the lint entry unchanged", async () => {
    const server = new FakeServer();
    const reply = {
      status: "success",
      memory_id: MEM_NOTE,
      scope: "working",
      version: 1,
      lint: [USER_FACT_LINT],
      context_id: CTX,
      context_name: "dev",
    };
    server.toolResults.remember = reply;
    const result = await makeClient(server).remember({
      contextId: CTX,
      summary: "The user has a knee injury and avoids stairs",
      content: "Since October.",
      type: "note",
    });
    expect(result.lint).toEqual([USER_FACT_LINT]);
    expect(result).toEqual(reply);
  });

  it("rememberBatch returns an item's lint entry unchanged and the envelope as before", async () => {
    const server = new FakeServer();
    const reply = {
      status: "success",
      results: [
        {
          index: 0,
          status: "success",
          memory_id: MEM_NOTE,
          scope: "working",
          lint: [USER_FACT_LINT],
        },
        { index: 1, status: "success", memory_id: MEM_A, scope: "working" },
      ],
      count: 2,
      succeeded: 2,
      failed: 0,
      context_id: CTX,
      context_name: "dev",
    };
    server.toolResults.remember_batch = reply;
    const result = await makeClient(server).rememberBatch({
      contextId: CTX,
      items: [
        {
          summary: "The user has a knee injury and avoids stairs",
          content: "Since October.",
          type: "note",
        },
        {
          summary: "Stair lift quote from the landlord",
          content: "Pending.",
          type: "note",
        },
      ],
    });
    expect(result.results[0]?.lint).toEqual([USER_FACT_LINT]);
    expect(result).not.toHaveProperty("lint");
    expect(result).toEqual(reply);
  });
});

describe("user_facts_lane owner rule while the mark is on (v0.189.0)", () => {
  it("an editor's change raises KaguraPermissionError with requiredRole owner", async () => {
    const server = new FakeServer();
    server.toolResults.update_search_config = LANE_REFUSAL;
    const err = await makeClient(server)
      .updateSearchConfig({ contextId: CTX, userFactsLane: false })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraPermissionError);
    expect((err as KaguraPermissionError).requiredRole).toBe("owner");
    expect((err as KaguraPermissionError).code).toBe("permission_denied");
    expect(server.toolCallArgs(0)).toEqual({
      context_id: CTX,
      user_facts_lane: false,
    });
  });
});
