/**
 * memory-cloud v0.191.0 (memory-cloud#3077, step 1 of 2): the recall LLM
 * selector no longer runs.
 *
 * - `update_search_config` still accepts and stores `llm_selector_enabled`,
 *   with no effect; a later server release removes the argument and then
 *   refuses a call that still carries it (`invalid_argument`).
 * - The search config keeps the `llm_selector_*` keys with fixed values
 *   (`llm_selector_effective` always `false`); `/system/info` keeps
 *   `features.llm_selector_require_plan`, always `false`.
 * - A recall reply never carries `selector` or `spans`.
 *
 * This SDK sends `llm_selector_enabled` only when the caller sets
 * `llmSelectorEnabled` (or gives `--llm-selector` / `--no-llm-selector`),
 * and then warns once per client that it is deprecated.
 */

import { describe, expect, it } from "vitest";

import { runCli, type CliDeps } from "../src/cli/run.js";
import { LLM_SELECTOR_DEPRECATION } from "../src/client.js";
import type { RecallResponse, SearchConfig } from "../src/index.js";
import { readModel, SEARCH_CONFIG, SERVER_INFO } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const MEM_A = "aaaaaaaa-0000-4000-8000-000000000001";

/** The `config` of a v0.191.0 `update_search_config` success (search_config.py). */
const CONFIG_0191 = {
  semantic_weight: 0.6,
  bm25_weight: 0.4,
  fetch_factor: 3,
  use_rerank: false,
  reranker_provider: null,
  reranker_model: null,
  reinforce_enabled: true,
  reinforce_max_boost: 0.15,
  reinforce_require_host_arbitration: false,
  routing_mode: "off",
  fusion: "auto",
  fusion_effective: "weighted",
  content_chunks_enabled: false,
  content_chunks_effective: false,
  // The stored value is still reported; recall no longer acts on it.
  llm_selector_enabled: true,
  llm_selector_effective: false,
  user_facts_lane: false,
};

/** The same `config` from a server that has removed the field (step 2). */
const CONFIG_WITHOUT_SELECTOR = Object.fromEntries(
  Object.entries(CONFIG_0191).filter(
    ([key]) => !key.startsWith("llm_selector_"),
  ),
);

function wired(config: Record<string, unknown> = CONFIG_0191) {
  const server = new FakeServer();
  server.toolResults.update_search_config = {
    status: "success",
    context_id: CTX,
    config,
  };
  const warnings: string[] = [];
  const client = makeClient(server, {
    warn: (message: string) => void warnings.push(message),
  });
  return { server, client, warnings };
}

describe("updateSearchConfig({ llmSelectorEnabled }) is deprecated (v0.191.0)", () => {
  it("sends nothing about the selector, and warns about nothing, unless the caller sets it", async () => {
    const { server, client, warnings } = wired();
    await client.updateSearchConfig({ contextId: CTX, fetchFactor: 4 });
    await client.updateSearchConfig({
      contextId: CTX,
      fetchFactor: 4,
      llmSelectorEnabled: null as unknown as boolean,
    });
    expect(server.toolCallArgs(0)).toEqual({
      context_id: CTX,
      fetch_factor: 4,
    });
    expect(server.toolCallArgs(1)).toEqual({
      context_id: CTX,
      fetch_factor: 4,
    });
    expect(warnings).toEqual([]);
  });

  it.each([true, false])(
    "still sends llm_selector_enabled: %s when set, with a deprecation warning",
    async (value) => {
      const { server, client, warnings } = wired();
      await client.updateSearchConfig({
        contextId: CTX,
        llmSelectorEnabled: value,
      });
      expect(server.toolCallArgs(0)).toEqual({
        context_id: CTX,
        llm_selector_enabled: value,
      });
      expect(warnings).toEqual([LLM_SELECTOR_DEPRECATION]);
    },
  );

  it("warns once per client, however often it is set", async () => {
    const { client, warnings } = wired();
    await client.updateSearchConfig({
      contextId: CTX,
      llmSelectorEnabled: false,
    });
    await client.updateSearchConfig({
      contextId: CTX,
      llmSelectorEnabled: true,
    });
    expect(warnings).toHaveLength(1);
    // A second client warns on its own.
    const other = wired();
    await other.client.updateSearchConfig({
      contextId: CTX,
      llmSelectorEnabled: false,
    });
    expect(other.warnings).toHaveLength(1);
  });

  it("names the version, the removal and the ways to stop sending it", () => {
    expect(LLM_SELECTOR_DEPRECATION).toContain("memory-cloud 0.191.0");
    expect(LLM_SELECTOR_DEPRECATION).toContain("refuses a call that sends it");
    expect(LLM_SELECTOR_DEPRECATION).toContain("llmSelectorEnabled");
    expect(LLM_SELECTOR_DEPRECATION).toContain("--no-llm-selector");
  });
});

describe("search config replies with and without the selector fields", () => {
  it("reads a v0.191.0 config: the stored value and an effective false", async () => {
    const { client } = wired();
    const result = await client.updateSearchConfig({
      contextId: CTX,
      fetchFactor: 3,
    });
    const config: SearchConfig = result.config;
    expect(config.llm_selector_enabled).toBe(true);
    expect(config.llm_selector_effective).toBe(false);
  });

  it("reads a config without any llm_selector_* key, as a later server sends it", async () => {
    const { client } = wired(CONFIG_WITHOUT_SELECTOR);
    const result = await client.updateSearchConfig({
      contextId: CTX,
      fetchFactor: 3,
    });
    expect(result.config).toEqual(CONFIG_WITHOUT_SELECTOR);
    expect(result.config.llm_selector_enabled).toBeUndefined();
  });

  it("the model reads both, and dumps the absent fields as null, as before", () => {
    const read = readModel(CONFIG_0191, SEARCH_CONFIG, "get_context_info");
    expect(read).toMatchObject({
      llm_selector_enabled: true,
      llm_selector_effective: false,
    });
    const without = readModel(
      CONFIG_WITHOUT_SELECTOR,
      SEARCH_CONFIG,
      "get_context_info",
    );
    expect(without).toMatchObject({
      llm_selector_enabled: null,
      llm_selector_effective: null,
      llm_selector_limit: null,
      llm_selector_in_use: null,
      llm_selector_disabled_reason: null,
      llm_selector_can_change: null,
    });
  });

  it("getContextInfo returns search_config as sent, with or without the selector keys", async () => {
    const server = new FakeServer();
    server.toolResults.get_context_info = {
      status: "success",
      context: {
        id: CTX,
        name: "n",
        search_config: {
          semantic_weight: 0.6,
          llm_selector_enabled: true,
          llm_selector_effective: false,
        },
      },
    };
    const client = makeClient(server);
    expect(
      (await client.getContextInfo({ contextId: CTX })).context?.search_config,
    ).toMatchObject({
      llm_selector_effective: false,
    });
    server.toolResults.get_context_info = {
      status: "success",
      context: { id: CTX, name: "n", search_config: { semantic_weight: 0.6 } },
    };
    const later = await client.getContextInfo({ contextId: CTX });
    expect(later.context?.search_config).toEqual({ semantic_weight: 0.6 });
  });
});

describe("/system/info's llm_selector_require_plan (always false from v0.191.0)", () => {
  const body = (features: Record<string, unknown>) => ({
    name: "Kagura Memory Cloud",
    version: "0.191.0",
    features,
  });

  it("reads false as sent, and false when a later server leaves the key out", () => {
    expect(
      readModel(body({ llm_selector_require_plan: false }), SERVER_INFO, "op")
        .features,
    ).toMatchObject({ llm_selector_require_plan: false });
    expect(readModel(body({}), SERVER_INFO, "op").features).toMatchObject({
      llm_selector_require_plan: false,
    });
  });

  it("getServerInfo reads a body without the key", async () => {
    const server = new FakeServer();
    server.restResults["/api/v1/system/info"] = body({
      content_chunks_require_plan: false,
    });
    const info = await makeClient(server).getServerInfo();
    expect(info.version).toBe("0.191.0");
    expect(info.features?.content_chunks_require_plan).toBe(false);
    // The body is returned as sent: the key stays absent (the model's
    // `false` default applies to the dump, not to the returned object).
    expect(info.features).not.toHaveProperty("llm_selector_require_plan");
  });
});

describe("recall replies without selector and spans (v0.191.0)", () => {
  const row = {
    memory_id: MEM_A,
    summary: "Deploy runbook",
    content: "Step 1 ...",
    type: "note",
    importance: 0.5,
    score: 0.7,
    created_at: "2026-11-20T00:00:00Z",
    updated_at: null,
  };

  it("reads a v0.191.0 reply of a context that had the selector on: no selector, no spans", async () => {
    const server = new FakeServer();
    server.toolResults.recall = {
      status: "success",
      results: [row],
      count: 1,
      context_id: CTX,
    };
    const reply: RecallResponse = await makeClient(server).recall({
      contextId: CTX,
      query: "deploy",
    });
    expect(reply).not.toHaveProperty("selector");
    expect(reply.results[0]).not.toHaveProperty("spans");
    expect(server.toolCallArgs(0)).toEqual({
      query: "deploy",
      k: 5,
      context_id: CTX,
    });
  });

  it("still reads an older server's reply that carries them", async () => {
    const server = new FakeServer();
    const older = {
      status: "success",
      results: [{ ...row, spans: [{ start: 0, end: 6 }] }],
      count: 1,
      selector: {
        applied: true,
        model: "m",
        kept: 1,
        dropped: 0,
        dropped_memory_ids: [],
      },
      context_id: CTX,
    };
    server.toolResults.recall = older;
    const reply = await makeClient(server).recall({
      contextId: CTX,
      query: "deploy",
    });
    expect(reply.selector?.applied).toBe(true);
    expect(reply.results[0]?.spans).toEqual([{ start: 0, end: 6 }]);
  });
});

interface Harness {
  deps: CliDeps;
  out: string[];
  err: string[];
  server: FakeServer;
}

function harness(): Harness {
  const out: string[] = [];
  const err: string[] = [];
  const server = new FakeServer();
  server.toolResults.update_search_config = {
    status: "success",
    context_id: CTX,
    config: CONFIG_0191,
  };
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    loadConfig: () => ({ api_key: "k", context_id: CTX }),
    makeClient: (o: Record<string, unknown>) => makeClient(server, o),
  } as unknown as CliDeps;
  return { deps, out, err, server };
}

describe("CLI: context search-config --llm-selector / --no-llm-selector are deprecated", () => {
  it.each([
    ["--llm-selector", true],
    ["--no-llm-selector", false],
  ] as const)(
    "%s still sends llm_selector_enabled: %s, with one note on stderr",
    async (flag, value) => {
      const h = harness();
      expect(
        await runCli(["context", "search-config", CTX, flag], h.deps),
      ).toBe(0);
      expect(h.server.toolCallArgs(0)).toEqual({
        context_id: CTX,
        llm_selector_enabled: value,
      });
      expect(h.err).toEqual([LLM_SELECTOR_DEPRECATION]);
      expect(JSON.parse(h.out.join("\n"))).toMatchObject({ status: "success" });
    },
  );

  it("without either flag nothing about the selector is sent and nothing is printed on stderr", async () => {
    const h = harness();
    expect(
      await runCli(
        ["context", "search-config", CTX, "--fusion", "rrf"],
        h.deps,
      ),
    ).toBe(0);
    expect(h.server.toolCallArgs(0)).toEqual({
      context_id: CTX,
      fusion: "rrf",
    });
    expect(h.err).toEqual([]);
  });

  it("--help marks both flags deprecated and no longer gives a selector example", async () => {
    const h = harness();
    expect(await runCli(["context", "search-config", "--help"], h.deps)).toBe(
      0,
    );
    const help = h.out.join("\n");
    const flat = help.replace(/\s+/g, " ");
    expect(flat).toContain(
      "--llm-selector Deprecated: no effect from server v0.191.0.",
    );
    expect(flat).toContain(
      "--no-llm-selector Deprecated: no effect from server v0.191.0.",
    );
    expect(flat).toContain(
      "--llm-selector and --no-llm-selector are deprecated",
    );
    expect(help).not.toContain("search-config CTX_UUID --no-llm-selector");
    expect(help).not.toContain("search-config CTX_UUID --llm-selector");
  });
});

describe("against a server that no longer declares llm_selector_enabled (the later release)", () => {
  // The v0.191.0 inputSchema of update_search_config, minus the argument the
  // later release removes (memory-cloud#3077, step 2).
  const DECLARED = {
    update_search_config: [
      "bm25_weight", "content_chunks_enabled", "context_id", "fetch_factor", "fusion", "reinforce_enabled",
      "reinforce_max_boost", "reinforce_require_host_arbitration", "reranker_model", "reranker_provider",
      "routing_mode", "semantic_weight", "use_rerank", "user_facts_lane",
    ],
  };

  it("a call without llmSelectorEnabled is accepted: nothing the server refuses is sent", async () => {
    const server = new FakeServer();
    server.declaredArguments = DECLARED;
    server.toolResults.update_search_config = { status: "success", context_id: CTX, config: CONFIG_WITHOUT_SELECTOR };
    const client = makeClient(server);
    await client.updateSearchConfig({
      contextId: CTX,
      semanticWeight: 0.5,
      bm25Weight: 0.5,
      fetchFactor: 4,
      useRerank: true,
      rerankerProvider: "voyage",
      rerankerModel: "rerank-2",
      reinforceEnabled: true,
      reinforceMaxBoost: 0.2,
      reinforceRequireHostArbitration: false,
      routingMode: "off",
      contentChunksEnabled: false,
      fusion: "rrf",
      userFactsLane: true,
    });
    expect(server.toolCallArgs(0)).not.toHaveProperty("llm_selector_enabled");
  });

  it("an explicit llmSelectorEnabled is refused there, after the warning that said so", async () => {
    const server = new FakeServer();
    server.declaredArguments = DECLARED;
    const warnings: string[] = [];
    const client = makeClient(server, { warn: (m: string) => void warnings.push(m) });
    const err = await client
      .updateSearchConfig({ contextId: CTX, fetchFactor: 4, llmSelectorEnabled: false })
      .catch((e: unknown) => e);
    expect((err as { code?: string }).code).toBe("invalid_argument");
    expect(warnings).toEqual([LLM_SELECTOR_DEPRECATION]);
  });
});
