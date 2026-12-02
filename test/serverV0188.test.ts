/**
 * memory-cloud v0.188.0 (memory-cloud#3020): Sleep applies verified
 * supersede suggestions as links (the deployment switch
 * `sleep_supersede_apply_enabled`, off by default), recorded as
 * `apply_supersede` actions, and `rollback_sleep_run` undoes them.
 *
 * The rollback summary gains `supersede_links_reversed`,
 * `supersede_links_kept` and `supersede_candidates_restored`, keys the
 * server adds only when a run had such actions
 * (services/sleep/supersede_apply.py, `undo_apply_supersede`). They are
 * fields of `RollbackSummary` after `related_indexes_reverted`, before
 * `errors`, as in the Python SDK 0.52.0's model, typed on a clean rollback
 * and on `KaguraPartialRollbackError.summary`. The model `sleep rollback`
 * prints leaves them out when absent, so a summary without them (any run
 * without such actions, or an older server) prints exactly as before.
 */

import { describe, expect, it } from "vitest";

import { formatDumpsJson } from "../src/cli/modelDump.js";
import { KaguraPartialRollbackError } from "../src/errors.js";
import { readModel, ROLLBACK_RESULT, ROLLBACK_SUMMARY } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const COUNTERS = ["supersede_links_reversed", "supersede_links_kept", "supersede_candidates_restored"];

describe("RollbackSummary supersede counters (v0.188.0+)", () => {
  it("are read after related_indexes_reverted and before errors", () => {
    const read = readModel(
      {
        edges_deleted: 0,
        supersede_links_reversed: 2,
        supersede_links_kept: 1,
        supersede_candidates_restored: 2,
        errors: [],
      },
      ROLLBACK_SUMMARY,
      "rollback_sleep_run",
    );
    const keys = Object.keys(read);
    expect(keys.slice(keys.indexOf("related_indexes_reverted"))).toEqual([
      "related_indexes_reverted",
      ...COUNTERS,
      "errors",
    ]);
    expect(COUNTERS.map((key) => read[key])).toEqual([2, 1, 2]);
    expect(formatDumpsJson(read)).toContain('"supersede_links_kept": 1');
  });

  it("each is read alone, as the server adds each only when used", () => {
    const read = readModel({ supersede_links_kept: 1, errors: [] }, ROLLBACK_SUMMARY, "rollback_sleep_run");
    expect(read).toHaveProperty("supersede_links_kept", 1);
    expect(read).not.toHaveProperty("supersede_links_reversed");
    expect(read).not.toHaveProperty("supersede_candidates_restored");
  });

  it("are left out when the server sends none, so the dump is as before", () => {
    const summary = { edges_deleted: 1, related_indexes_reverted: 0, errors: [] };
    const read = readModel(summary, ROLLBACK_SUMMARY, "rollback_sleep_run");
    for (const key of COUNTERS) expect(read).not.toHaveProperty(key);
    expect(formatDumpsJson(read)).not.toContain("supersede");
    const result = readModel(
      { report_id: "r-1", status: "rolled_back", rollback_summary: summary },
      ROLLBACK_RESULT,
      "rollback_sleep_run",
    );
    expect(formatDumpsJson(result)).not.toContain("supersede");
  });

  it("refuse null and a count that is no integer, as the Python SDK's `int = 0` does", () => {
    expect(() => readModel({ supersede_links_reversed: null }, ROLLBACK_SUMMARY, "rollback_sleep_run")).toThrow(
      "supersede_links_reversed",
    );
    expect(() => readModel({ supersede_links_kept: "one" }, ROLLBACK_SUMMARY, "rollback_sleep_run")).toThrow(
      "supersede_links_kept",
    );
  });

  it("a clean rollback returns them, typed", async () => {
    const server = new FakeServer();
    server.toolResults.rollback_sleep_run = {
      status: "rolled_back",
      report_id: "r-1",
      rollback_summary: { edges_deleted: 0, supersede_links_reversed: 3, supersede_candidates_restored: 2, errors: [] },
    };
    const result = await makeClient(server).rollbackSleepRun({ contextId: CTX, reportId: "r-1" });
    const reversed: number | undefined = result.rollback_summary.supersede_links_reversed;
    const restored: number | undefined = result.rollback_summary.supersede_candidates_restored;
    expect(reversed).toBe(3);
    expect(restored).toBe(2);
    expect(result.rollback_summary.supersede_links_kept ?? 0).toBe(0);
  });

  it("a partial rollback's summary carries them", async () => {
    const server = new FakeServer();
    server.toolResults.rollback_sleep_run = {
      status: "error",
      error: "partial_rollback",
      message: "1 action could not be reversed",
      report_id: "r-1",
      rollback_summary: { supersede_links_kept: 1, errors: ["Action 42 (merge): edge changed"] },
    };
    const err = await makeClient(server)
      .rollbackSleepRun({ contextId: CTX, reportId: "r-1" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraPartialRollbackError);
    const kept: number | undefined = (err as KaguraPartialRollbackError).summary.supersede_links_kept;
    expect(kept).toBe(1);
  });
});
