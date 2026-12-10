/**
 * memory-cloud v0.200.0: what reaches this SDK (#175).
 *
 * - Per-request hybrid weights on `recall` (memory-cloud#3149):
 *   `semantic_weight` / `bm25_weight`, both or neither, each 0..1, summing
 *   to 1 within 1e-6, only with `search_mode` omitted or `hybrid`; the reply
 *   carries `hybrid_weights` when the request had them.
 * - `/system/info` `features.user_fact_mark`, `store_turns` and
 *   `content_chunks` (memory-cloud#3147).
 * - `get_usage` `turn_memories` follows the plan-aware "stores turns" rule
 *   (memory-cloud#3147): a pass-through, documented on `UsageInfo`.
 *
 * The REST recall / share recall / public search routes that also take the
 * weights are not wrapped by this SDK.
 */

import { describe, expect, it } from "vitest";

import type {
  RecallHybridWeights,
  RecallResponse,
  ServerFeatures,
} from "../src/index.js";
import { readModel, SERVER_INFO } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000002";

function recallReply(
  extra: Record<string, unknown> = {},
): Record<string, unknown> {
  return { status: "success", results: [], count: 0, ...extra };
}

describe("recall semanticWeight / bm25Weight (v0.200.0)", () => {
  it("sends both weights as snake_case wire keys when set", async () => {
    const server = new FakeServer();
    server.toolResults.recall = recallReply({
      hybrid_weights: {
        semantic_weight: 0.3,
        bm25_weight: 0.7,
        fusion: "weighted",
      },
    });
    const reply: RecallResponse = await makeClient(server).recall({
      contextId: CTX,
      query: "deploy",
      semanticWeight: 0.3,
      bm25Weight: 0.7,
    });
    expect(server.toolCallArgs()).toEqual({
      query: "deploy",
      k: 5,
      context_id: CTX,
      semantic_weight: 0.3,
      bm25_weight: 0.7,
    });
    const weights: RecallHybridWeights | undefined = reply.hybrid_weights;
    expect(weights).toEqual({
      semantic_weight: 0.3,
      bm25_weight: 0.7,
      fusion: "weighted",
    });
  });

  it("sends neither key when neither is set (null counts as unset)", async () => {
    const server = new FakeServer();
    server.toolResults.recall = recallReply();
    const reply = await makeClient(server).recall({
      contextId: CTX,
      query: "deploy",
      semanticWeight: null as unknown as undefined,
      bm25Weight: undefined,
    });
    const args = server.toolCallArgs();
    expect(args).not.toHaveProperty("semantic_weight");
    expect(args).not.toHaveProperty("bm25_weight");
    expect(reply.hybrid_weights).toBeUndefined();
  });

  it.each([
    [{ semanticWeight: 1, bm25Weight: 0 }, undefined],
    [{ semanticWeight: 0, bm25Weight: 1 }, "hybrid"],
    // 0.1 + 0.2 is 0.30000000000000004 in binary floating point.
    [{ semanticWeight: 0.1 + 0.2, bm25Weight: 0.7 }, undefined],
    [{ semanticWeight: 0.5000005, bm25Weight: 0.5 }, undefined],
  ] as const)("accepts %o with searchMode %s", async (weights, searchMode) => {
    const server = new FakeServer();
    server.toolResults.recall = recallReply();
    await makeClient(server).recall({
      contextId: CTX,
      query: "q",
      ...weights,
      ...(searchMode ? { searchMode } : {}),
    });
    const args = server.toolCallArgs();
    expect(args.semantic_weight).toBe(weights.semanticWeight);
    expect(args.bm25_weight).toBe(weights.bm25Weight);
    if (searchMode) expect(args.search_mode).toBe(searchMode);
  });

  it("works with contextIds too", async () => {
    const server = new FakeServer();
    server.toolResults.recall = recallReply();
    await makeClient(server).recall({
      contextIds: [CTX, "c0ffee00-0000-4000-8000-000000000003"],
      query: "q",
      semanticWeight: 0.8,
      bm25Weight: 0.2,
    });
    expect(server.toolCallArgs()).toMatchObject({
      semantic_weight: 0.8,
      bm25_weight: 0.2,
    });
  });

  it.each([
    [{ semanticWeight: 0.5 }, /^semanticWeight and bm25Weight go together: pass both or neither$/],
    [{ bm25Weight: 0.5 }, /^semanticWeight and bm25Weight go together: pass both or neither$/],
    [
      { semanticWeight: 1.5, bm25Weight: -0.5 },
      /semanticWeight must be a number from 0 to 1, got 1\.5/,
    ],
    [
      { semanticWeight: 0.5, bm25Weight: -0.0001 },
      /bm25Weight must be a number from 0 to 1/,
    ],
    [
      { semanticWeight: Number.NaN, bm25Weight: 0.5 },
      /semanticWeight must be a number from 0 to 1/,
    ],
    [
      { semanticWeight: Number.POSITIVE_INFINITY, bm25Weight: 0 },
      /semanticWeight must be a number from 0 to 1/,
    ],
    [
      { semanticWeight: true, bm25Weight: 0 },
      /semanticWeight must be a number from 0 to 1, got True/,
    ],
    [
      { semanticWeight: "0.5", bm25Weight: 0.5 },
      /semanticWeight must be a number from 0 to 1, got '0\.5'/,
    ],
    [
      { semanticWeight: 0.5, bm25Weight: 0.6 },
      /^semanticWeight and bm25Weight must sum to 1, got 0\.5 \+ 0\.6 = 1\.1$/,
    ],
    [{ semanticWeight: 0.5, bm25Weight: 0.49999 }, /must sum to 1/],
  ])("throws before any request on %o", async (weights, message) => {
    const server = new FakeServer();
    const err = await makeClient(server)
      .recall({ contextId: CTX, query: "q", ...(weights as object) })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toMatch(message);
    expect(server.requests).toEqual([]);
  });

  it.each(["semantic", "keyword"] as const)(
    "throws before any request with searchMode %s",
    async (searchMode) => {
      const server = new FakeServer();
      const err = await makeClient(server)
        .recall({
          contextId: CTX,
          query: "q",
          searchMode,
          semanticWeight: 0.5,
          bm25Weight: 0.5,
        })
        .catch((e: unknown) => e);
      expect((err as Error).message).toMatch(
        /^semanticWeight and bm25Weight need searchMode 'hybrid', got '/,
      );
      expect(server.requests).toEqual([]);
    },
  );

  it("still reports an invalid searchMode as such", async () => {
    const server = new FakeServer();
    const err = await makeClient(server)
      .recall({
        contextId: CTX,
        query: "q",
        searchMode: "fuzzy" as unknown as "hybrid",
        semanticWeight: 0.5,
        bm25Weight: 0.5,
      })
      .catch((e: unknown) => e);
    expect((err as Error).message).toBe('Invalid searchMode: "fuzzy"');
  });

  it("types hybrid_weights beside degraded keyword-only results", async () => {
    const server = new FakeServer();
    server.toolResults.recall = recallReply({
      degraded: true,
      degraded_reason: "embedding_unavailable",
      hybrid_weights: {
        semantic_weight: 0.6,
        bm25_weight: 0.4,
        fusion: "weighted",
      },
    });
    const reply = await makeClient(server).recall({
      contextId: CTX,
      query: "q",
      semanticWeight: 0.6,
      bm25Weight: 0.4,
    });
    expect(reply.degraded).toBe(true);
    expect(reply.hybrid_weights?.fusion).toBe("weighted");
  });
});

describe("ServerFeatures user_fact_mark / store_turns / content_chunks (v0.200.0)", () => {
  const body = (features: Record<string, unknown>) => ({
    name: "Kagura Memory Cloud",
    version: "0.200.0",
    features,
  });

  it("reads the three flags as sent", () => {
    const read = readModel(
      body({ user_fact_mark: true, store_turns: true, content_chunks: true }),
      SERVER_INFO,
      "KaguraClient.get_server_info",
    ) as { features?: Record<string, unknown> };
    expect(read.features).toMatchObject({
      user_fact_mark: true,
      store_turns: true,
      content_chunks: true,
    });
  });

  it("reads false when an older server leaves them out", () => {
    const read = readModel(
      body({}),
      SERVER_INFO,
      "KaguraClient.get_server_info",
    );
    expect(read.features).toMatchObject({
      user_fact_mark: false,
      store_turns: false,
      content_chunks: false,
    });
  });

  it("getServerInfo returns them typed", async () => {
    const server = new FakeServer();
    server.restResults["/api/v1/system/info"] = body({
      user_fact_mark: true,
      store_turns: false,
      content_chunks: true,
    });
    const features: ServerFeatures | undefined = (
      await makeClient(server).getServerInfo()
    ).features;
    const mark: boolean | undefined = features?.user_fact_mark;
    const turns: boolean | undefined = features?.store_turns;
    const chunks: boolean | undefined = features?.content_chunks;
    expect([mark, turns, chunks]).toEqual([true, false, true]);
  });
});
