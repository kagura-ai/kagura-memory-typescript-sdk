/**
 * memory-cloud v0.193.0 (memory-cloud#3091): stored conversation turns.
 *
 * - The setting: REST `GET` / `PUT /api/v1/contexts/{id}/store-turns`
 *   (`getStoreTurns` / `setStoreTurns`), and MCP `update_context`'s
 *   `store_turns` / `store_turns_ack` (`updateContext`). Turning it on needs
 *   the notice's version: REST answers `409` with `reason`
 *   `store_turns_notice_required`, MCP a reply with `status: "notice"`.
 * - `get_context_info` and `bootstrap` carry `context.store_turns` only while
 *   the setting is on; a missing key means "do not send".
 * - `list` (`filters.include_turns`), `changes_since`, `bootstrap`
 *   (`include_turns`) and REST `/memory/list` (`include_turns`) leave stored
 *   turns out unless asked.
 * - Refusals: `feature_not_available` with `store_turns_paused`, the
 *   `quota_type`s `turn_memories` / `turns_per_day`, `conflict` with a
 *   `reason`; the lint code `store_turns_off`.
 *
 * Every new argument is sent only when set, and a reply without the new
 * keys (an older server) reads as before.
 */

import { describe, expect, it } from "vitest";

import { formatDumpsJson } from "../src/cli/modelDump.js";
import {
  KaguraError,
  KaguraFeatureNotAvailableError,
  KaguraNotFoundError,
  KaguraPermissionError,
  KaguraQuotaError,
  KaguraResponseError,
  KaguraStoreTurnsNoticeError,
} from "../src/errors.js";
import type {
  SetStoreTurnsOptions,
  StoreTurnsBlock,
  StoreTurnsNoticeReply,
} from "../src/index.js";
import { BOOTSTRAP_RESPONSE, readModel } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const PATH = `/api/v1/contexts/${CTX}/store-turns`;

const NOTICE =
  "While this setting is on, each finished conversation turn is stored as it is, for 30 days.";

/** A v0.194.0 `StoreTurnsResponse` (models/schemas.py). */
const STATUS_OFF = {
  enabled: false,
  send: false,
  reason: "off",
  type: "conversation",
  retention_days: 30,
  turn_retention_days: null,
  retention_default_days: 30,
  tombstone_grace_days: 7,
  changed_at: null,
  changed_by: null,
  turn_count: 0,
  unjudged_count: 0,
  unjudged_hold_days: 7,
  can_change: true,
  disabled_reason: null,
  notice: NOTICE,
  notice_version: "2",
  also_changed: [],
};

const BLOCK_ON: StoreTurnsBlock = {
  enabled: true,
  send: true,
  type: "conversation",
  retention_days: 30,
};

function restError(
  status: number,
  code: string,
  message: string,
  details: Record<string, unknown>,
) {
  return { status, body: JSON.stringify({ error: code, message, details }) };
}

describe("getStoreTurns / setStoreTurns (REST)", () => {
  it("getStoreTurns reads the setting, checked and returned as sent", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = STATUS_OFF;
    const status = await makeClient(server).getStoreTurns(CTX);
    expect(status).toEqual(STATUS_OFF);
    expect(server.requests.at(-1)).toMatchObject({
      method: "GET",
      body: undefined,
    });
    expect(new URL(server.requests.at(-1)!.url).pathname).toBe(PATH);
  });

  it("getStoreTurns refuses a body that is not a StoreTurns", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = { ...STATUS_OFF, turn_count: "many" };
    const err = await makeClient(server)
      .getStoreTurns(CTX)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraResponseError);
  });

  it("a 404 (no such context, or a server before v0.193.0) is a KaguraNotFoundError", async () => {
    const server = new FakeServer();
    const err = await makeClient(server)
      .getStoreTurns(CTX)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraNotFoundError);
  });

  it("setStoreTurns sends only what is given: enabled, ack, and null as the reset", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = {
      ...STATUS_OFF,
      enabled: true,
      send: true,
      reason: null,
      also_changed: ["user_facts_lane"],
    };
    const client = makeClient(server);
    // The options type is reachable from the package entry point.
    const turnOn: SetStoreTurnsOptions = { contextId: CTX, enabled: true, ack: STATUS_OFF.notice_version };
    const on = await client.setStoreTurns(turnOn);
    expect(on.also_changed).toEqual(["user_facts_lane"]);
    await client.setStoreTurns({ contextId: CTX, turnRetentionDays: null });
    await client.setStoreTurns({
      contextId: CTX,
      turnRetentionDays: 90,
      enabled: false,
    });
    const puts = server.requests.filter((r) => r.method === "PUT");
    expect(puts.map((r) => r.body)).toEqual([
      { enabled: true, ack: STATUS_OFF.notice_version },
      { turn_retention_days: null },
      { enabled: false, turn_retention_days: 90 },
    ]);
    expect(puts[0]!.headers["content-type"]).toBe("application/json");
  });

  it("refuses an empty change or a retention period out of range, before any request", async () => {
    const server = new FakeServer();
    const client = makeClient(server);
    await expect(client.setStoreTurns({ contextId: CTX })).rejects.toThrow(
      "setStoreTurns needs enabled, turnRetentionDays or both",
    );
    await expect(
      client.setStoreTurns({ contextId: CTX, ack: STATUS_OFF.notice_version }),
    ).rejects.toThrow("needs enabled");
    for (const days of [0, 366, 1.5]) {
      await expect(
        client.setStoreTurns({ contextId: CTX, turnRetentionDays: days }),
      ).rejects.toThrow(
        "turnRetentionDays must be a whole number from 1 to 365, or null",
      );
    }
    expect(server.requests).toEqual([]);
  });

  it("the notice refusal (409 store_turns_notice_required) is a KaguraStoreTurnsNoticeError", async () => {
    const server = new FakeServer();
    server.restResponses[PATH] = restError(
      409,
      "RES-002",
      "Show the notice to the user and send its version as ack.",
      {
        reason: "store_turns_notice_required",
        notice_version: "2",
        notice: NOTICE,
      },
    );
    const err = await makeClient(server)
      .setStoreTurns({ contextId: CTX, enabled: true })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraStoreTurnsNoticeError);
    const notice = err as KaguraStoreTurnsNoticeError;
    expect(notice.notice).toBe(NOTICE);
    expect(notice.noticeVersion).toBe("2");
    expect(notice.code).toBe("RES-002");
    expect(notice.details.reason).toBe("store_turns_notice_required");
    expect(notice.message).toBe(
      "HTTP 409: Show the notice to the user and send its version as ack.",
    );
  });

  it("the other 409 refusals keep their reason", async () => {
    for (const reason of [
      "store_turns_private_only",
      "store_turns_share_key",
      "store_turns_mark_off",
      "store_turns_changed",
    ]) {
      const server = new FakeServer();
      server.restResponses[PATH] = restError(409, "RES-002", "Refused.", {
        reason,
      });
      const err = await makeClient(server)
        .setStoreTurns({ contextId: CTX, enabled: true, ack: STATUS_OFF.notice_version })
        .catch((e: unknown) => e);
      expect(err).toBeInstanceOf(KaguraError);
      expect(err).not.toBeInstanceOf(KaguraStoreTurnsNoticeError);
      expect((err as KaguraError).code).toBe("RES-002");
      expect((err as KaguraError).details.reason).toBe(reason);
    }
  });

  it("a deployment or plan gate (403 FEAT-001) is a KaguraFeatureNotAvailableError", async () => {
    const server = new FakeServer();
    server.restResponses[PATH] = restError(
      403,
      "FEAT-001",
      "This deployment does not store conversation turns.",
      {
        feature: "store_turns",
        gate: "deployment",
      },
    );
    const err = await makeClient(server)
      .setStoreTurns({ contextId: CTX, enabled: true, ack: STATUS_OFF.notice_version })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraFeatureNotAvailableError);
    expect((err as KaguraFeatureNotAvailableError).gate).toBe("deployment");
    expect((err as KaguraFeatureNotAvailableError).message).toBe(
      "This deployment does not store conversation turns.",
    );
  });

  it("a caller who is not the owner, or an agent credential (403 AUTH-101), is a KaguraPermissionError", async () => {
    const server = new FakeServer();
    server.restResponses[PATH] = restError(
      403,
      "AUTH-101",
      "Insufficient permissions",
      {},
    );
    const err = await makeClient(server)
      .setStoreTurns({ contextId: CTX, enabled: false })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraPermissionError);
    expect((err as KaguraPermissionError).code).toBe("AUTH-101");
  });
});

describe("updateContext({ storeTurns, storeTurnsAck }) (MCP)", () => {
  /** update_context's inputSchema properties at v0.192.0. */
  const DECLARED_V0192 = [
    "context_id",
    "description",
    "display_name",
    "is_locked",
    "is_public",
    "resource_id",
    "summary",
    "usage_guide",
  ];

  it("sends both only when set", async () => {
    const server = new FakeServer();
    server.declaredArguments = {
      update_context: [...DECLARED_V0192, "store_turns", "store_turns_ack"],
    };
    const client = makeClient(server);
    await client.updateContext({ contextId: CTX, summary: "s" });
    await client.updateContext({ contextId: CTX, storeTurns: false });
    await client.updateContext({
      contextId: CTX,
      storeTurns: true,
      storeTurnsAck: STATUS_OFF.notice_version,
    });
    expect(server.toolCallArgs(0)).toEqual({ context_id: CTX, summary: "s" });
    expect(server.toolCallArgs(1)).toEqual({
      context_id: CTX,
      store_turns: false,
    });
    expect(server.toolCallArgs(2)).toEqual({
      context_id: CTX,
      store_turns: true,
      store_turns_ack: STATUS_OFF.notice_version,
    });
  });

  it("refuses storeTurnsAck without storeTurns: true, before any request", async () => {
    const server = new FakeServer();
    const client = makeClient(server);
    await expect(
      client.updateContext({ contextId: CTX, storeTurnsAck: STATUS_OFF.notice_version }),
    ).rejects.toThrow("storeTurnsAck is sent together with storeTurns: true");
    await expect(
      client.updateContext({
        contextId: CTX,
        storeTurns: false,
        storeTurnsAck: STATUS_OFF.notice_version,
      }),
    ).rejects.toThrow("storeTurnsAck");
    expect(server.requests).toEqual([]);
  });

  it("returns the notice (status: notice) as a reply, not an error", async () => {
    const server = new FakeServer();
    const reply: StoreTurnsNoticeReply = {
      status: "notice",
      notice_version: "2",
      notice: NOTICE,
      message:
        'Nothing changed. Show the notice to the user. When they agree, call update_context again with store_turns=true and store_turns_ack="2".',
    };
    server.toolResults.update_context = reply;
    const result = await makeClient(server).updateContext({
      contextId: CTX,
      storeTurns: true,
    });
    expect(result).toEqual(reply);
  });

  it("a success carries the block and also_changed as sent", async () => {
    const server = new FakeServer();
    server.toolResults.update_context = {
      status: "success",
      message: "Context 'dev' updated successfully.",
      updated_fields: ["store_turns"],
      store_turns: BLOCK_ON,
      also_changed: ["user_facts_lane"],
      context_id: CTX,
    };
    const result = await makeClient(server).updateContext({
      contextId: CTX,
      storeTurns: true,
      storeTurnsAck: STATUS_OFF.notice_version,
    });
    expect(result.store_turns).toEqual(BLOCK_ON);
    expect(result.also_changed).toEqual(["user_facts_lane"]);
  });

  it("a conflict keeps its reason; an agent credential is a KaguraPermissionError", async () => {
    const server = new FakeServer();
    server.toolResults.update_context = {
      status: "error",
      error: "conflict",
      message:
        "This context still holds stored conversation turns. Delete them or wait for their retention period.",
      reason: "stored_turns_remain",
    };
    const conflict = await makeClient(server)
      .updateContext({ contextId: CTX, isPublic: true })
      .catch((e: unknown) => e);
    expect((conflict as KaguraError).code).toBe("conflict");
    expect((conflict as KaguraError).details.reason).toBe(
      "stored_turns_remain",
    );

    server.toolResults.update_context = {
      status: "error",
      error: "permission_denied",
      message: "Permission denied for this operation.",
    };
    const denied = await makeClient(server)
      .updateContext({ contextId: CTX, storeTurns: false })
      .catch((e: unknown) => e);
    expect(denied).toBeInstanceOf(KaguraPermissionError);
  });

  it("a server before v0.193.0 refuses the argument (invalid_argument)", async () => {
    const server = new FakeServer();
    server.declaredArguments = { update_context: DECLARED_V0192 };
    const err = await makeClient(server)
      .updateContext({ contextId: CTX, storeTurns: true })
      .catch((e: unknown) => e);
    expect((err as KaguraError).code).toBe("invalid_argument");
  });
});

describe("context.store_turns in getContextInfo and bootstrap", () => {
  const bootstrapReply = (context: Record<string, unknown>) => ({
    status: "success",
    degraded: false,
    context: {
      id: CTX,
      name: "dev",
      is_private: true,
      is_locked: false,
      ...context,
    },
    components: { pinned: null, upcoming: null, changes: null },
  });

  it("getContextInfo returns the block, and its absence, as sent", async () => {
    const server = new FakeServer();
    server.toolResults.get_context_info = {
      status: "success",
      context: {
        id: CTX,
        name: "dev",
        search_config: {},
        store_turns: { ...BLOCK_ON, send: false, reason: "plan" },
      },
      stats: {
        total_memories: 12,
        working_memories: 2,
        persistent_memories: 10,
        turn_memories: 4,
      },
    };
    const client = makeClient(server);
    const info = await client.getContextInfo({ contextId: CTX });
    expect(info.context.store_turns).toEqual({
      ...BLOCK_ON,
      send: false,
      reason: "plan",
    });
    expect(info.stats?.turn_memories).toBe(4);

    server.toolResults.get_context_info = {
      status: "success",
      context: { id: CTX, name: "dev" },
    };
    const older = await client.getContextInfo({ contextId: CTX });
    expect(older.context).not.toHaveProperty("store_turns");
  });

  it("bootstrap reads the block and dumps it after search_config; without it, as before", async () => {
    const withBlock = readModel(
      bootstrapReply({ store_turns: BLOCK_ON }),
      BOOTSTRAP_RESPONSE,
      "bootstrap",
    );
    const without = readModel(
      bootstrapReply({}),
      BOOTSTRAP_RESPONSE,
      "bootstrap",
    );
    const context = withBlock.context as Record<string, unknown>;
    expect(context.store_turns).toEqual(BLOCK_ON);
    expect(Object.keys(context).slice(-2)).toEqual([
      "search_config",
      "store_turns",
    ]);
    expect(without.context).not.toHaveProperty("store_turns");
    expect(formatDumpsJson(without)).not.toContain("store_turns");
    // A paused block keeps its reason.
    const paused = readModel(
      bootstrapReply({
        store_turns: {
          enabled: true,
          send: false,
          reason: "deployment",
          type: "conversation",
          retention_days: 30,
        },
      }),
      BOOTSTRAP_RESPONSE,
      "bootstrap",
    );
    expect(
      (paused.context as Record<string, unknown>).store_turns,
    ).toMatchObject({ send: false, reason: "deployment" });
  });

  it("bootstrap reads a block it cannot read as null (do not send), and the reply says so", async () => {
    const server = new FakeServer();
    server.toolResults.bootstrap = bootstrapReply({
      store_turns: { enabled: true, send: "yes" },
    });
    const reply = await makeClient(server).bootstrap({ contextId: CTX });
    expect(reply.context?.store_turns).toBeNull();
  });

  it("bootstrap sends include_turns only when set", async () => {
    const server = new FakeServer();
    server.toolResults.bootstrap = bootstrapReply({ store_turns: BLOCK_ON });
    const client = makeClient(server);
    const reply = await client.bootstrap({ contextId: CTX });
    await client.bootstrap({ contextId: CTX, includeTurns: true });
    await client.bootstrap({ contextId: CTX, includeTurns: false });
    expect(reply.context?.store_turns).toEqual(BLOCK_ON);
    expect(server.toolCallArgs(0)).toEqual({ context_id: CTX });
    expect(server.toolCallArgs(1)).toEqual({
      context_id: CTX,
      include_turns: true,
    });
    expect(server.toolCallArgs(2)).toEqual({
      context_id: CTX,
      include_turns: false,
    });
  });
});

describe("includeTurns on the list and change reads", () => {
  it("changesSince sends include_turns only when set", async () => {
    const server = new FakeServer();
    server.toolResults.changes_since = {
      status: "success",
      changes: [],
      has_more: false,
    };
    const client = makeClient(server);
    await client.changesSince({ contextId: CTX, since: "2026-12-01" });
    await client.changesSince({
      contextId: CTX,
      since: "2026-12-01",
      includeTurns: true,
    });
    expect(server.toolCallArgs(0)).not.toHaveProperty("include_turns");
    expect(server.toolCallArgs(1)).toMatchObject({ include_turns: true });
  });

  it("listMatching merges it into a copy of filters, and refuses it beside filters.include_turns", async () => {
    const server = new FakeServer();
    server.toolResults.list = {
      status: "success",
      memories: [],
      total: 0,
      has_more: false,
    };
    const client = makeClient(server);
    const filters = { type: "note" };
    await client.listMatching({ contextId: CTX, filters, includeTurns: true });
    await client.listMatching({ contextId: CTX, includeTurns: false });
    await client.listMatching({ contextId: CTX, filters });
    expect(server.toolCallArgs(0).filters).toEqual({
      type: "note",
      include_turns: true,
    });
    expect(filters).toEqual({ type: "note" });
    expect(server.toolCallArgs(1).filters).toEqual({ include_turns: false });
    expect(server.toolCallArgs(2).filters).toEqual({ type: "note" });
    await expect(
      client.listMatching({
        contextId: CTX,
        filters: { include_turns: true },
        includeTurns: true,
      }),
    ).rejects.toThrow(
      "includeTurns and filters.include_turns are the same filter; give one of them",
    );
  });

  it("listMemories sends the include_turns query parameter only when set", async () => {
    const server = new FakeServer();
    server.restResults["/api/v1/memory/list"] = { memories: [], total: 0 };
    const client = makeClient(server);
    await client.listMemories({ contextId: CTX });
    await client.listMemories({ contextId: CTX, includeTurns: true });
    const urls = server.requests.map((r) => new URL(r.url));
    expect(urls[0]!.searchParams.has("include_turns")).toBe(false);
    expect(urls[1]!.searchParams.get("include_turns")).toBe("true");
  });
});

describe("writing turns: refusals, quotas and lint", () => {
  it("a paused context's refusal carries storeTurnsPaused", async () => {
    const server = new FakeServer();
    server.toolResults.remember = {
      status: "error",
      error: "feature_not_available",
      message:
        "This context stores conversation turns, but turn storage is switched off on this deployment. Nothing was stored.",
      feature: "store_turns",
      gate: "deployment",
      store_turns_paused: "deployment",
    };
    const err = await makeClient(server)
      .remember({
        contextId: CTX,
        summary: "Turn 1",
        content: "user: hi\nassistant: hello",
        type: "conversation",
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraFeatureNotAvailableError);
    expect((err as KaguraFeatureNotAvailableError).storeTurnsPaused).toBe(
      "deployment",
    );
    expect(
      new KaguraFeatureNotAvailableError("other").storeTurnsPaused,
    ).toBeNull();
  });

  it.each(["turn_memories", "turns_per_day"])(
    "quota_type %s is a KaguraQuotaError, with or without a gate",
    async (quotaType) => {
      for (const gate of [{ gate: "quota" }, {}]) {
        const server = new FakeServer();
        server.toolResults.remember = {
          status: "error",
          error: "quota_exceeded",
          message: "Turn pool full.",
          quota_type: quotaType,
          current: 100,
          limit: 100,
          ...gate,
        };
        const err = await makeClient(server)
          .remember({
            contextId: CTX,
            summary: "Turn",
            content: "c",
            type: "conversation",
          })
          .catch((e: unknown) => e);
        expect(err).toBeInstanceOf(KaguraQuotaError);
        expect((err as KaguraQuotaError).quotaType).toBe(quotaType);
      }
    },
  );

  it("the store_turns_off lint entry passes through", async () => {
    const server = new FakeServer();
    const lint = [
      {
        code: "store_turns_off",
        hint: "This context does not store conversation turns.",
      },
    ];
    server.toolResults.remember = { status: "success", memory_id: "m-1", lint };
    const result = await makeClient(server).remember({
      contextId: CTX,
      summary: "Turn",
      content: "c",
      type: "conversation",
    });
    expect(result.lint).toEqual(lint);
  });

  it("getUsage passes turn_memories through", async () => {
    const server = new FakeServer();
    const usage = {
      status: "success",
      plan: "free",
      memories: { used: 1, limit: 10, percentage: 10 },
      contexts: { used: 1, limit: 3 },
      members: { used: 1, limit: 1 },
      mcp_calls_per_day: { used: 1, limit: 100 },
      capacity_lock: null,
      turn_memories: { used: 4, limit: 10, percentage: 40 },
    };
    server.toolResults.get_usage = usage;
    expect((await makeClient(server).getUsage()).turn_memories).toEqual({
      used: 4,
      limit: 10,
      percentage: 40,
    });
  });
});

describe("the documented sending contract (README, Stored conversation turns)", () => {
  /** The README example, as a function: one remember per finished turn, only while `send` is true. */
  async function storeTurn(
    client: ReturnType<typeof makeClient>,
    block: StoreTurnsBlock | null | undefined,
    turn: { user: string; assistant: string },
  ): Promise<boolean> {
    if (block?.send !== true) return false;
    const result = await client.remember({
      contextId: CTX,
      type: block.type,
      summary: turn.user.slice(0, 80),
      content: `user: ${turn.user}\nassistant: ${turn.assistant}`,
    });
    return !(result.lint ?? []).some(
      (entry) => entry.code === "store_turns_off",
    );
  }

  it("sends nothing without the block or while it says send: false", async () => {
    const server = new FakeServer();
    const client = makeClient(server);
    const turn = { user: "What is due today?", assistant: "The report." };
    expect(await storeTurn(client, undefined, turn)).toBe(false);
    expect(await storeTurn(client, null, turn)).toBe(false);
    expect(
      await storeTurn(
        client,
        { ...BLOCK_ON, send: false, reason: "plan" },
        turn,
      ),
    ).toBe(false);
    expect(server.requests).toEqual([]);
    expect(await storeTurn(client, BLOCK_ON, turn)).toBe(true);
    expect(server.toolCallArgs(0)).toMatchObject({
      type: "conversation",
      summary: "What is due today?",
    });
  });

  it("rememberBatch returns the stop conditions on each item's row instead of throwing", async () => {
    // Shapes from the server's per-item mapping (remember_batch, #3091).
    const results = [
      { index: 0, status: "success", memory_id: "m-1", lint: [{ code: "store_turns_off" }] },
      {
        index: 1,
        status: "error",
        error: "feature_not_available",
        message: "paused",
        store_turns_paused: "plan",
        gate: "feature",
      },
      {
        index: 2,
        status: "error",
        error: "quota_exceeded",
        message: "full",
        quota_type: "turn_memories",
      },
    ];
    const server = new FakeServer();
    server.toolResults.remember_batch = {
      status: "partial",
      results,
      count: 3,
      succeeded: 1,
      candidates: 0,
      failed: 2,
      skipped: 0,
    };
    const item = { type: "conversation", summary: "Turn", content: "user: a\nassistant: b" };
    const reply = await makeClient(server).rememberBatch({
      contextId: CTX,
      items: [item, item, item],
    });
    expect(reply.results[0]?.lint).toEqual([{ code: "store_turns_off" }]);
    expect(reply.results[1]).toMatchObject({ store_turns_paused: "plan" });
    expect(reply.results[2]).toMatchObject({ quota_type: "turn_memories" });
  });
});
