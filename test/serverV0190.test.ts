/**
 * memory-cloud v0.190.0 (memory-cloud#3076): whether the user-fact mark runs.
 *
 * - A context's search config gains `user_fact_mark_state`, computed by the
 *   server and never set by a client: `"off"` (the deployment does not run
 *   the mark), `"on"` (memories of the context are judged while
 *   `user_facts_lane` is on) or `"plan"` (the deployment runs the mark as a
 *   plan feature and the workspace's plan lacks it: the lane returns `fact`
 *   memories only). REST sends `null` when it could not be determined; the
 *   MCP results of `update_search_config` (`config`) and `get_context_info`
 *   (`search_config`) leave the key out then.
 * - `/api/v1/system/info` gains `features.user_fact_mark_require_plan`.
 */

import { describe, expect, it } from "vitest";

import { formatDumpsJson } from "../src/cli/modelDump.js";
import type { SearchConfig, ServerFeatures } from "../src/index.js";
import { readModel, SEARCH_CONFIG, SERVER_INFO } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";

/** A v0.190.0 `get_context_info` search_config (tools/context.py). */
const SEARCH_CONFIG_0190 = {
  semantic_weight: 0.6,
  bm25_weight: 0.4,
  fetch_factor: 3,
  use_rerank: false,
  reranker_provider: "voyage",
  reranker_model: "rerank-2",
  fusion: "auto",
  fusion_effective: "weighted",
  llm_selector_enabled: false,
  llm_selector_effective: false,
  user_facts_lane: true,
  user_fact_mark_state: "on",
};

describe("SearchConfig.user_fact_mark_state (v0.190.0)", () => {
  it.each(["off", "on", "plan"])(
    "the model keeps %s, after user_facts_lane",
    (state) => {
      const read = readModel(
        { ...SEARCH_CONFIG_0190, user_fact_mark_state: state },
        SEARCH_CONFIG,
        "get_context_info",
      );
      expect(read.user_fact_mark_state).toBe(state);
      expect(Object.keys(read).slice(-2)).toEqual([
        "user_facts_lane",
        "user_fact_mark_state",
      ]);
      expect(formatDumpsJson(read)).toContain(
        `"user_fact_mark_state": "${state}"`,
      );
    },
  );

  it("keeps a value a later server adds, as a plain string", () => {
    const read = readModel(
      { user_fact_mark_state: "paused" },
      SEARCH_CONFIG,
      "get_context_info",
    );
    expect(read.user_fact_mark_state).toBe("paused");
  });

  it("keeps a REST null (undetermined) as null", () => {
    const read = readModel(
      { user_facts_lane: false, user_fact_mark_state: null },
      SEARCH_CONFIG,
      "op",
    );
    expect(read).toHaveProperty("user_fact_mark_state", null);
  });

  it("leaves it out when the key is absent (undetermined on MCP, or an older server), so the dump is as before", () => {
    const { user_fact_mark_state: _, ...older } = SEARCH_CONFIG_0190;
    const read = readModel(older, SEARCH_CONFIG, "get_context_info");
    expect(read).not.toHaveProperty("user_fact_mark_state");
    expect(formatDumpsJson(read)).not.toContain("user_fact_mark_state");
    expect(formatDumpsJson(read)).toBe(
      formatDumpsJson(
        readModel({ ...older }, SEARCH_CONFIG, "get_context_info"),
      ),
    );
  });

  it("refuses a value that is not a string, as the Python SDK's model does", () => {
    expect(() =>
      readModel({ user_fact_mark_state: 1 }, SEARCH_CONFIG, "get_context_info"),
    ).toThrow("user_fact_mark_state");
  });

  it("getContextInfo and updateSearchConfig return it as sent, typed", async () => {
    const server = new FakeServer();
    server.toolResults.get_context_info = {
      status: "success",
      context: {
        id: CTX,
        name: "n",
        search_config: { ...SEARCH_CONFIG_0190, user_fact_mark_state: "plan" },
      },
    };
    server.toolResults.update_search_config = {
      status: "success",
      context_id: CTX,
      config: { ...SEARCH_CONFIG_0190, user_fact_mark_state: "off" },
    };
    const client = makeClient(server);
    const config: SearchConfig | undefined = (
      await client.getContextInfo({ contextId: CTX })
    ).context?.search_config;
    const state: string | null | undefined = config?.user_fact_mark_state;
    expect(state).toBe("plan");
    const updated = await client.updateSearchConfig({
      contextId: CTX,
      userFactsLane: true,
    });
    expect(updated.config.user_fact_mark_state).toBe("off");
    // Computed by the server: nothing new is sent.
    expect(server.toolCallArgs(1)).toEqual({
      context_id: CTX,
      user_facts_lane: true,
    });
  });
});

describe("ServerFeatures.user_fact_mark_require_plan (v0.190.0)", () => {
  const body = (features: Record<string, unknown>) => ({
    name: "Kagura Memory Cloud",
    version: "0.190.0",
    features,
  });

  it("reads the flag as sent, after llm_selector_require_plan", () => {
    const read = readModel(
      body({ user_fact_mark_require_plan: true }),
      SERVER_INFO,
      "KaguraClient.get_server_info",
    ) as { features?: Record<string, unknown> };
    expect(read.features?.user_fact_mark_require_plan).toBe(true);
    const keys = Object.keys(read.features ?? {});
    expect(keys.indexOf("user_fact_mark_require_plan")).toBe(
      keys.indexOf("llm_selector_require_plan") + 1,
    );
  });

  it("reads false when an older server leaves it out", () => {
    const read = readModel(
      body({}),
      SERVER_INFO,
      "KaguraClient.get_server_info",
    );
    expect(read.features).toMatchObject({ user_fact_mark_require_plan: false });
  });

  it("getServerInfo returns it typed", async () => {
    const server = new FakeServer();
    server.restResults["/api/v1/system/info"] = body({
      user_fact_mark_require_plan: true,
    });
    const features: ServerFeatures | undefined = (
      await makeClient(server).getServerInfo()
    ).features;
    const flag: boolean | undefined = features?.user_fact_mark_require_plan;
    expect(flag).toBe(true);
  });
});
