/**
 * memory-cloud v0.192.0 (memory-cloud#3077, step 2 of 2): the recall LLM
 * selector is removed.
 *
 * - `update_search_config` no longer declares `llm_selector_enabled`: an MCP
 *   call that sends it is refused with `invalid_argument` (the message names
 *   it as removed) and changes nothing. REST ignores the field.
 * - The search-config answers, `/system/info` and the plan answers no longer
 *   carry the selector keys.
 *
 * SDK 0.24.0 (#162, step 2): `UpdateSearchConfigOptions.llmSelectorEnabled`
 * and `context search-config --llm-selector / --no-llm-selector` are gone,
 * nothing about the selector is ever sent, and the six `llm_selector_*`
 * fields leave `SearchConfig` (and the CLI's model dumps). A reply from an
 * older server that still carries them reads as before: the model drops
 * unknown keys.
 */

import { describe, expect, it } from "vitest";

import { runCli, type CliDeps } from "../src/cli/run.js";
import { formatDumpsJson } from "../src/cli/modelDump.js";
import type { UpdateSearchConfigOptions } from "../src/index.js";
import {
  BOOTSTRAP_RESPONSE,
  readModel,
  SEARCH_CONFIG,
} from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";

/** The update_search_config inputSchema of v0.192.0 (_definitions.py). */
const DECLARED_V0192 = {
  update_search_config: [
    "bm25_weight",
    "content_chunks_enabled",
    "context_id",
    "fetch_factor",
    "fusion",
    "reinforce_enabled",
    "reinforce_max_boost",
    "reinforce_require_host_arbitration",
    "reranker_model",
    "reranker_provider",
    "routing_mode",
    "semantic_weight",
    "use_rerank",
    "user_facts_lane",
  ],
};

const SELECTOR_KEYS = {
  llm_selector_enabled: true,
  llm_selector_effective: false,
  llm_selector_limit: null,
  llm_selector_in_use: 0,
  llm_selector_disabled_reason: null,
  llm_selector_can_change: true,
};

describe("updateSearchConfig never sends llm_selector_enabled (SDK 0.24.0)", () => {
  it("ignores an option of that name from untyped code, and warns about nothing", async () => {
    const server = new FakeServer();
    server.declaredArguments = DECLARED_V0192;
    server.toolResults.update_search_config = {
      status: "success",
      context_id: CTX,
      config: {},
    };
    const warnings: string[] = [];
    const client = makeClient(server, {
      warn: (m: string) => void warnings.push(m),
    });
    for (const value of [true, false]) {
      const options = {
        contextId: CTX,
        fetchFactor: 4,
        llmSelectorEnabled: value,
      };
      await client.updateSearchConfig(
        options as unknown as UpdateSearchConfigOptions,
      );
    }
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

  it("is no longer a typed option", () => {
    const options: UpdateSearchConfigOptions = {
      contextId: CTX,
      // @ts-expect-error -- removed in SDK 0.24.0 (#162)
      llmSelectorEnabled: true,
    };
    expect(options.contextId).toBe(CTX);
  });
});

describe("replies that still carry the selector keys (memory-cloud before v0.192.0)", () => {
  it("updateSearchConfig returns the config as sent", async () => {
    const server = new FakeServer();
    const config = {
      semantic_weight: 0.6,
      bm25_weight: 0.4,
      ...SELECTOR_KEYS,
      user_facts_lane: false,
    };
    server.toolResults.update_search_config = {
      status: "success",
      context_id: CTX,
      config,
    };
    const result = await makeClient(server).updateSearchConfig({
      contextId: CTX,
      fetchFactor: 3,
    });
    expect(result.config).toEqual(config);
  });

  it("the SearchConfig model drops them as unknown keys, and reads the rest as before", () => {
    const withKeys = readModel(
      { semantic_weight: 0.5, ...SELECTOR_KEYS },
      SEARCH_CONFIG,
      "get_context_info",
    );
    const without = readModel(
      { semantic_weight: 0.5 },
      SEARCH_CONFIG,
      "get_context_info",
    );
    expect(withKeys).toEqual(without);
    expect(
      Object.keys(withKeys).some((key) => key.startsWith("llm_selector_")),
    ).toBe(false);
  });

  it("a bootstrap reply with them reads, and its dump leaves them out", async () => {
    const reply = (searchConfig: Record<string, unknown>) => ({
      status: "success",
      degraded: false,
      context: { id: CTX, name: "dev", search_config: searchConfig },
      components: { pinned: null, upcoming: null, changes: null },
    });
    const older = readModel(
      reply({ semantic_weight: 0.6, ...SELECTOR_KEYS }),
      BOOTSTRAP_RESPONSE,
      "bootstrap",
    );
    const later = readModel(
      reply({ semantic_weight: 0.6 }),
      BOOTSTRAP_RESPONSE,
      "bootstrap",
    );
    expect(formatDumpsJson(older)).toBe(formatDumpsJson(later));
    expect(formatDumpsJson(older)).not.toContain("llm_selector");

    const server = new FakeServer();
    server.toolResults.bootstrap = reply({
      semantic_weight: 0.6,
      ...SELECTOR_KEYS,
    });
    const read = await makeClient(server).bootstrap({ contextId: CTX });
    expect(read.context?.search_config).toMatchObject({ semantic_weight: 0.6 });
  });
});

function harness() {
  const out: string[] = [];
  const err: string[] = [];
  const server = new FakeServer();
  server.toolResults.update_search_config = {
    status: "success",
    context_id: CTX,
    config: {},
  };
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    loadConfig: () => ({ api_key: "k", context_id: CTX }),
    makeClient: (o: Record<string, unknown>) => makeClient(server, o),
  } as unknown as CliDeps;
  return { deps, out, err, server };
}

describe("CLI: context search-config has no selector flags (SDK 0.24.0)", () => {
  it.each(["--llm-selector", "--no-llm-selector"])(
    "%s is an unknown option: exit 2, nothing sent",
    async (flag) => {
      const h = harness();
      expect(
        await runCli(["context", "search-config", CTX, flag], h.deps),
      ).toBe(2);
      expect(h.err.join("\n")).toContain(`No such option: ${flag}`);
      expect(h.server.requests).toEqual([]);
    },
  );

  it("--help does not mention the selector", async () => {
    const h = harness();
    expect(await runCli(["context", "search-config", "--help"], h.deps)).toBe(
      0,
    );
    expect(h.out.join("\n")).not.toMatch(/selector/i);
  });
});
