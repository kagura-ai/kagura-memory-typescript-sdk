/**
 * memory-cloud v0.194.0 (memory-cloud#3098): the user-fact mark judges
 * stored conversation turns on a lane of its own, a daily catch-up judges
 * the turns left without a verdict, and retention holds such a turn up to
 * `TURN_UNJUDGED_HOLD_DAYS` past its period.
 *
 * - `GET` / `PUT /api/v1/contexts/{id}/store-turns` add `unjudged_count`
 *   and `unjudged_hold_days`.
 * - `get_context_info` carries `stats.turns_unjudged` when it is above 0.
 * - The notice is version `"2"`.
 *
 * Additive: a v0.193.0 reply without the new keys reads as before.
 */

import { describe, expect, it } from "vitest";

import type { ContextInfo, StoreTurns } from "../src/index.js";
import { readModel, STORE_TURNS } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const PATH = `/api/v1/contexts/${CTX}/store-turns`;

/** A v0.193.0 `StoreTurnsResponse` (models/schemas.py). */
const STATUS_0193 = {
  enabled: true,
  send: true,
  reason: null,
  type: "conversation",
  retention_days: 30,
  turn_retention_days: null,
  retention_default_days: 30,
  tombstone_grace_days: 7,
  changed_at: "2026-12-04T10:00:00Z",
  changed_by: "user-1",
  turn_count: 12,
  can_change: true,
  disabled_reason: null,
  notice:
    "While this setting is on, each finished conversation turn is stored.",
  notice_version: "1",
  also_changed: [],
};

/** The same answer from v0.194.0: two more fields, notice version 2. */
const STATUS_0194 = {
  ...STATUS_0193,
  unjudged_count: 3,
  unjudged_hold_days: 7,
  notice_version: "2",
};

describe("store-turns: unjudged_count / unjudged_hold_days (v0.194.0)", () => {
  it("getStoreTurns returns both fields as sent", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = STATUS_0194;
    const status: StoreTurns = await makeClient(server).getStoreTurns(CTX);
    expect(status.unjudged_count).toBe(3);
    expect(status.unjudged_hold_days).toBe(7);
    expect(status.notice_version).toBe("2");
    expect(status).toEqual(STATUS_0194);
  });

  it("a hold of 0 (removed at the period) reads as 0, not as absent", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = {
      ...STATUS_0194,
      unjudged_count: 0,
      unjudged_hold_days: 0,
    };
    const status = await makeClient(server).getStoreTurns(CTX);
    expect(status.unjudged_count).toBe(0);
    expect(status.unjudged_hold_days).toBe(0);
  });

  it("the model round-trips the fields and leaves them out when not sent", () => {
    expect(readModel(STATUS_0194, STORE_TURNS, "t")).toMatchObject({
      unjudged_count: 3,
      unjudged_hold_days: 7,
    });
    const old = readModel(STATUS_0193, STORE_TURNS, "t");
    expect(old).not.toHaveProperty("unjudged_count");
    expect(old).not.toHaveProperty("unjudged_hold_days");
  });

  it("a v0.193.0 answer (no new keys) still reads", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = STATUS_0193;
    const status = await makeClient(server).getStoreTurns(CTX);
    expect(status).toEqual(STATUS_0193);
    expect(status.unjudged_count).toBeUndefined();
  });

  it("refuses an unjudged_count that is not a whole number", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = { ...STATUS_0194, unjudged_count: "some" };
    await expect(makeClient(server).getStoreTurns(CTX)).rejects.toThrow(
      "unjudged_count",
    );
  });
});

describe("get_context_info: stats.turns_unjudged (v0.194.0)", () => {
  it("is returned as sent when above 0", async () => {
    const server = new FakeServer();
    server.toolResults.get_context_info = {
      status: "success",
      context: { id: CTX, name: "dev" },
      stats: {
        total_memories: 20,
        working_memories: 0,
        persistent_memories: 20,
        turn_memories: 12,
        turns_unjudged: 3,
      },
    };
    const info: ContextInfo = await makeClient(server).getContextInfo({ contextId: CTX });
    expect(info.stats?.turns_unjudged).toBe(3);
    expect(info.stats?.turn_memories).toBe(12);
  });

  it("is absent when the server leaves it out (0, or a server before v0.194.0)", async () => {
    const server = new FakeServer();
    server.toolResults.get_context_info = {
      status: "success",
      context: { id: CTX, name: "dev" },
      stats: {
        total_memories: 20,
        working_memories: 0,
        persistent_memories: 20,
        turn_memories: 12,
      },
    };
    const info = await makeClient(server).getContextInfo({ contextId: CTX });
    expect(info.stats).not.toHaveProperty("turns_unjudged");
  });
});
