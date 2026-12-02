/**
 * memory-cloud v0.186.0: two reply fields this SDK reads.
 *
 * - `GET /api/v1/resources/{resource_id}/indexer-status` gains
 *   `pending_events` (memory-cloud#3038): the resource's events the indexer
 *   has not applied yet, 0 once it caught up, `null` when the server has no
 *   resource row for the slug.
 * - Sleep run summaries (`get_sleep_history` rows, `get_sleep_report`'s
 *   report) gain `budget_limited_phases` (memory-cloud#3019): `{phase:
 *   "skipped" | "cut"}`, `{}` when the budget limited no phase.
 *
 * Both are read as the Python SDK 0.52.0's models read them, in its field
 * order, and left out of the read when an older server does not send them,
 * so its reply reads and dumps exactly as before.
 */

import { describe, expect, it } from "vitest";

import { formatDumpsJson } from "../src/cli/modelDump.js";
import type { IndexerStatusResponse, SleepReport, SleepReportDetail } from "../src/index.js";
import { INDEXER_STATUS_RESPONSE, readModel, SLEEP_REPORT, SLEEP_REPORT_DETAIL } from "../src/pyModels.js";
import { ResourceClient } from "../src/resourceClient.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";

/** A v0.186.0 indexer-status body (api/routes/resource_indexer.py). */
const STATUS_0186 = {
  resource_id: "products",
  state: {
    job_status: "idle",
    last_run_at: null,
    next_run_at: null,
    active_version: 1,
    last_offset: 40,
    lag_seconds: null,
    metrics: { applied_upserts: 3, applied_deletes: 0, errors: 0, failed_events: 0, skipped_reason: null },
  },
  recent_events: [],
  pending_events: 2,
};

describe("IndexerStatusResponse.pending_events (v0.186.0)", () => {
  it("is read as sent, after recent_events", () => {
    const read = readModel(STATUS_0186, INDEXER_STATUS_RESPONSE, "ResourceClient.get_indexer_status");
    expect(read.pending_events).toBe(2);
    expect(Object.keys(read)).toEqual(["resource_id", "state", "recent_events", "pending_events"]);
    expect(formatDumpsJson(read)).toContain('"pending_events": 2');
  });

  it("keeps 0 (caught up) and null (no resource row)", () => {
    const caughtUp = readModel({ ...STATUS_0186, pending_events: 0 }, INDEXER_STATUS_RESPONSE, "op");
    expect(caughtUp).toHaveProperty("pending_events", 0);
    const noRow = readModel(
      { resource_id: "products", state: null, recent_events: [], pending_events: null },
      INDEXER_STATUS_RESPONSE,
      "op",
    );
    expect(noRow).toHaveProperty("pending_events", null);
    expect(formatDumpsJson(noRow)).toContain('"pending_events": null');
  });

  it("is left out when an older server does not send it, so the dump is as before", () => {
    const { pending_events: _, ...older } = STATUS_0186;
    const read = readModel(older, INDEXER_STATUS_RESPONSE, "op");
    expect(read).not.toHaveProperty("pending_events");
    expect(formatDumpsJson(read)).not.toContain("pending_events");
  });

  it("refuses a count that is not an integer, as the Python SDK's model does", () => {
    expect(() =>
      readModel({ ...STATUS_0186, pending_events: "two" }, INDEXER_STATUS_RESPONSE, "ResourceClient.get_indexer_status"),
    ).toThrow("pending_events");
  });

  it("getIndexerStatus returns it typed, and nothing new is sent", async () => {
    const server = new FakeServer();
    server.restResults["/api/v1/resources/products/indexer-status"] = STATUS_0186;
    const client = new ResourceClient({ apiKey: "kagura_test", baseUrl: "https://x.test", fetch: server.fetch });
    const status: IndexerStatusResponse = await client.getIndexerStatus("products");
    const pending: number | null | undefined = status.pending_events;
    expect(pending).toBe(2);
    const url = new URL(server.requests[server.requests.length - 1]!.url);
    expect(url.pathname).toBe("/api/v1/resources/products/indexer-status");
    expect(url.search).toBe("");
  });
});

/** A v0.186.0 `get_sleep_history` row (mcp_server/tools/sleep.py). */
const ROW_0186 = {
  report_id: "r-1",
  context_id: CTX,
  status: "completed",
  source: "sleep",
  started_at: null,
  completed_at: null,
  memories_processed: 12,
  edges_created: 1,
  memories_merged: 0,
  memories_promoted: 0,
  llm_calls_made: 4,
  llm_tokens_used: 900,
  llm_call_failures: 0,
  budget_limited_phases: { dedup_merge: "cut", consolidation: "skipped" },
};

describe("SleepReport.budget_limited_phases (v0.186.0)", () => {
  it("is read in the server's phase order, after source", () => {
    const read = readModel(ROW_0186, SLEEP_REPORT, "get_sleep_history");
    expect(read.budget_limited_phases).toEqual({ dedup_merge: "cut", consolidation: "skipped" });
    expect(Object.keys(read.budget_limited_phases as object)).toEqual(["dedup_merge", "consolidation"]);
    expect(Object.keys(read).slice(-2)).toEqual(["source", "budget_limited_phases"]);
  });

  it("keeps {} (no phase limited), and a value a later server adds as a plain string", () => {
    expect(readModel({ ...ROW_0186, budget_limited_phases: {} }, SLEEP_REPORT, "op").budget_limited_phases).toEqual(
      {},
    );
    expect(
      readModel({ ...ROW_0186, budget_limited_phases: { reindex: "deferred" } }, SLEEP_REPORT, "op")
        .budget_limited_phases,
    ).toEqual({ reindex: "deferred" });
  });

  it("keeps null as null, as the Python SDK's `dict[str, str] | None` does", () => {
    expect(readModel({ ...ROW_0186, budget_limited_phases: null }, SLEEP_REPORT, "op")).toHaveProperty(
      "budget_limited_phases",
      null,
    );
  });

  it("is left out when an older server does not send it, so the dump is as before", () => {
    const { budget_limited_phases: _, ...older } = ROW_0186;
    const read = readModel(older, SLEEP_REPORT, "get_sleep_history");
    expect(read).not.toHaveProperty("budget_limited_phases");
    expect(formatDumpsJson(read)).not.toContain("budget_limited_phases");
  });

  it("refuses a value that is not a string, or a map that is not an object", () => {
    expect(() =>
      readModel({ ...ROW_0186, budget_limited_phases: { dedup_merge: 1 } }, SLEEP_REPORT, "get_sleep_history"),
    ).toThrow("budget_limited_phases.dedup_merge");
    expect(() =>
      readModel({ ...ROW_0186, budget_limited_phases: ["dedup_merge"] }, SLEEP_REPORT, "get_sleep_history"),
    ).toThrow("budget_limited_phases");
  });

  it("the detail reads it after source, before its own fields", () => {
    const detail = readModel(
      { ...ROW_0186, memories_flagged: 0, embedding_calls_made: 0, action_count: 0 },
      SLEEP_REPORT_DETAIL,
      "get_sleep_report",
    );
    const keys = Object.keys(detail);
    expect(keys.indexOf("budget_limited_phases")).toBe(keys.indexOf("source") + 1);
    expect(keys.indexOf("memories_flagged")).toBe(keys.indexOf("budget_limited_phases") + 1);
  });

  it("getSleepHistory and getSleepReport return it typed", async () => {
    const server = new FakeServer();
    server.toolResults.get_sleep_history = { status: "success", reports: [ROW_0186], count: 1 };
    server.toolResults.get_sleep_report = {
      status: "success",
      report: { ...ROW_0186, memories_flagged: 0, embedding_calls_made: 2 },
      actions: [],
      action_count: 0,
      actions_has_more: false,
      actions_next_cursor: null,
    };
    const client = makeClient(server);
    const rows: SleepReport[] = await client.getSleepHistory({ contextId: CTX });
    const phases: Record<string, string> | null | undefined = rows[0]?.budget_limited_phases;
    expect(phases).toEqual({ dedup_merge: "cut", consolidation: "skipped" });
    const detail: SleepReportDetail = await client.getSleepReport({ contextId: CTX, reportId: "r-1" });
    expect(detail.budget_limited_phases).toEqual({ dedup_merge: "cut", consolidation: "skipped" });
  });
});
