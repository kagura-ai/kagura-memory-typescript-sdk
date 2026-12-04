/**
 * memory-cloud v0.193.0 (memory-cloud#3095): a per-context setting for the
 * user-fact mark.
 *
 * - `update_search_config` takes `user_fact_mark` (`"auto"` / `"off"`) and
 *   returns it under `config`, right after `user_facts_lane`;
 *   `get_context_info` returns it under `search_config`.
 * - `user_fact_mark_state` gains a fourth value, `context_off`.
 * - Changing it takes the context owner or a workspace owner/admin:
 *   `permission_denied` with `required_role: "owner"` for an editor.
 *
 * The SDK sends `userFactMark` only when set (a server before v0.193.0
 * refuses the unknown argument with `invalid_argument`), and reads replies
 * with and without the key.
 */

import { describe, expect, it } from "vitest";

import { formatDumpsJson } from "../src/cli/modelDump.js";
import { runCli, type CliDeps } from "../src/cli/run.js";
import { KaguraError, KaguraPermissionError } from "../src/errors.js";
import type { SearchConfig } from "../src/index.js";
import { readModel, SEARCH_CONFIG } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";

/** The `config` of a v0.193.0 `update_search_config` success (tools/search_config.py). */
const CONFIG_0193 = {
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
  user_facts_lane: true,
  user_fact_mark: "off",
  user_fact_mark_state: "context_off",
};

/** update_search_config's inputSchema properties, v0.192.0 and v0.193.0. */
const DECLARED_V0192 = [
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
];
const DECLARED_V0193 = [...DECLARED_V0192, "user_fact_mark"];

function wired(declared: readonly string[] = DECLARED_V0193) {
  const server = new FakeServer();
  server.declaredArguments = { update_search_config: declared };
  server.toolResults.update_search_config = {
    status: "success",
    context_id: CTX,
    config: CONFIG_0193,
  };
  return { server, client: makeClient(server) };
}

describe("updateSearchConfig({ userFactMark }) (v0.193.0)", () => {
  it.each(["auto", "off"] as const)(
    "sends user_fact_mark: %s when set",
    async (value) => {
      const { server, client } = wired();
      await client.updateSearchConfig({ contextId: CTX, userFactMark: value });
      expect(server.toolCallArgs(0)).toEqual({
        context_id: CTX,
        user_fact_mark: value,
      });
    },
  );

  it("sends nothing about it unless set (undefined and null alike)", async () => {
    const { server, client } = wired(DECLARED_V0192);
    await client.updateSearchConfig({ contextId: CTX, fetchFactor: 4 });
    await client.updateSearchConfig({
      contextId: CTX,
      fetchFactor: 4,
      userFactMark: null as unknown as "off",
    });
    expect(server.toolCallArgs(0)).toEqual({
      context_id: CTX,
      fetch_factor: 4,
    });
    expect(server.toolCallArgs(1)).toEqual({
      context_id: CTX,
      fetch_factor: 4,
    });
  });

  it("turns the lane on with the mark off in one call", async () => {
    const { server, client } = wired();
    const result = await client.updateSearchConfig({
      contextId: CTX,
      userFactsLane: true,
      userFactMark: "off",
    });
    expect(server.toolCallArgs(0)).toEqual({
      context_id: CTX,
      user_facts_lane: true,
      user_fact_mark: "off",
    });
    const config: SearchConfig = result.config;
    expect(config.user_fact_mark).toBe("off");
    expect(config.user_fact_mark_state).toBe("context_off");
  });

  it("a server before v0.193.0 refuses the argument (invalid_argument)", async () => {
    const { client } = wired(DECLARED_V0192);
    const err = await client
      .updateSearchConfig({ contextId: CTX, userFactMark: "off" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraError);
    expect((err as KaguraError).code).toBe("invalid_argument");
  });

  it("an editor's change is a KaguraPermissionError with requiredRole owner", async () => {
    const server = new FakeServer();
    server.toolResults.update_search_config = {
      status: "error",
      error: "permission_denied",
      message:
        "Only the context owner or a workspace owner/admin can change user_fact_mark.",
      required_role: "owner",
      help: "Ask the context owner or a workspace owner/admin to change user_fact_mark. Other search settings need only editor access.",
    };
    const err = await makeClient(server)
      .updateSearchConfig({ contextId: CTX, userFactMark: "off" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraPermissionError);
    expect((err as KaguraPermissionError).requiredRole).toBe("owner");
  });
});

describe("user_fact_mark and user_fact_mark_state in replies", () => {
  it("the model reads user_fact_mark after the lane and passes context_off through", () => {
    const read = readModel(CONFIG_0193, SEARCH_CONFIG, "update_search_config");
    expect(read).toMatchObject({
      user_fact_mark: "off",
      user_fact_mark_state: "context_off",
    });
    const keys = Object.keys(read);
    expect(keys.indexOf("user_fact_mark")).toBe(
      keys.indexOf("user_facts_lane") + 1,
    );
    expect(keys.indexOf("user_fact_mark_state")).toBe(
      keys.indexOf("user_fact_mark") + 1,
    );
  });

  it("a reply without user_fact_mark (an older server) leaves the key out of the read and the dump", () => {
    const { user_fact_mark: _mark, ...older } = CONFIG_0193;
    const read = readModel(
      { ...older, user_fact_mark_state: "on" },
      SEARCH_CONFIG,
      "get_context_info",
    );
    expect(read).not.toHaveProperty("user_fact_mark");
    expect(formatDumpsJson(read)).not.toContain('user_fact_mark"');
    expect(read.user_fact_mark_state).toBe("on");
  });

  it("getContextInfo returns search_config.user_fact_mark as sent", async () => {
    const server = new FakeServer();
    server.toolResults.get_context_info = {
      status: "success",
      context: {
        id: CTX,
        name: "n",
        search_config: {
          semantic_weight: 0.6,
          user_facts_lane: false,
          user_fact_mark: "auto",
          user_fact_mark_state: "on",
        },
      },
    };
    const info = await makeClient(server).getContextInfo({ contextId: CTX });
    expect(info.context.search_config?.user_fact_mark).toBe("auto");
  });
});

function harness() {
  const out: string[] = [];
  const err: string[] = [];
  const server = new FakeServer();
  server.toolResults.update_search_config = {
    status: "success",
    context_id: CTX,
    config: CONFIG_0193,
  };
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    loadConfig: () => ({ api_key: "k", context_id: CTX }),
    makeClient: (o: Record<string, unknown>) => makeClient(server, o),
  } as unknown as CliDeps;
  return { deps, out, err, server };
}

describe("CLI: context search-config --user-fact-mark", () => {
  it.each(["auto", "off"])(
    "--user-fact-mark %s is sent, and the config prints with the field",
    async (value) => {
      const h = harness();
      expect(
        await runCli(
          ["context", "search-config", CTX, "--user-fact-mark", value],
          h.deps,
        ),
      ).toBe(0);
      expect(h.server.toolCallArgs(0)).toEqual({
        context_id: CTX,
        user_fact_mark: value,
      });
      expect(JSON.parse(h.out.join("\n")).config).toMatchObject({
        user_fact_mark: "off",
      });
      expect(h.err).toEqual([]);
    },
  );

  it("goes with --user-facts-lane in one call", async () => {
    const h = harness();
    expect(
      await runCli(
        [
          "context",
          "search-config",
          CTX,
          "--user-facts-lane",
          "--user-fact-mark",
          "off",
        ],
        h.deps,
      ),
    ).toBe(0);
    expect(h.server.toolCallArgs(0)).toEqual({
      context_id: CTX,
      user_facts_lane: true,
      user_fact_mark: "off",
    });
  });

  it("is not sent unless given", async () => {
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
  });

  it("refuses another value before any request (exit 2)", async () => {
    const h = harness();
    expect(
      await runCli(
        ["context", "search-config", CTX, "--user-fact-mark", "on"],
        h.deps,
      ),
    ).toBe(2);
    expect(h.err.join("\n")).toContain(
      "Invalid value for '--user-fact-mark': 'on' is not one of 'auto', 'off'.",
    );
    expect(h.server.requests).toEqual([]);
  });
});
