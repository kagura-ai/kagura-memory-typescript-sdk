/**
 * memory-cloud v0.195.0 (memory-cloud#3104): stored conversation turns are
 * tightened.
 *
 * - A `conversation` write to a context that does not store turns is
 *   refused: `remember`, `remember_batch` items and
 *   `update_memory(external_id=…)` answer `conflict` with `reason`
 *   `store_turns_off`, and nothing is stored (the lint code is gone).
 * - Only a person in the web UI turns the setting on: an API key, an OAuth
 *   access token or MCP is refused, and `store_turns_ack` is removed from
 *   the tool. The SDK keeps reading the setting and turning it off.
 * - `disabled_reason` gains `web_session`, the answer gains `can_turn_off`,
 *   and the notice is version `"3"`.
 * - An edit no longer gives a memory the type `conversation`; an
 *   `external_id` replacement of a stored turn must itself be one.
 */

import { describe, expect, it } from "vitest";

import {
  KaguraError,
  KaguraPermissionError,
  KaguraStoreTurnsOffError,
} from "../src/errors.js";
import * as sdk from "../src/index.js";
import type {
  SetStoreTurnsOptions,
  StoreTurns,
  UpdateContextOptions,
} from "../src/index.js";
import { readModel, STORE_TURNS } from "../src/pyModels.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const PATH = `/api/v1/contexts/${CTX}/store-turns`;

/** The server's refusal of a conversation write (services/turn_store.py `raise_off`). */
const OFF_REFUSAL = {
  status: "error",
  error: "conflict",
  message:
    "This context does not store conversation turns. Nothing was stored.",
  reason: "store_turns_off",
};

/** A v0.195.0 `StoreTurnsResponse`, as an API key reads it (models/schemas.py). */
const STATUS_0195 = {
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
  can_change: false,
  disabled_reason: "web_session",
  can_turn_off: true,
  notice:
    "While this setting is on, each finished conversation turn is stored.",
  notice_version: "3",
  also_changed: [],
};

describe("a conversation write to a context that does not store turns (v0.195.0)", () => {
  it("remember throws KaguraStoreTurnsOffError, keeping the server's code and reason", async () => {
    const server = new FakeServer();
    server.toolResults.remember = OFF_REFUSAL;
    const err = await makeClient(server)
      .remember({
        contextId: CTX,
        summary: "Turn",
        content: "user: a\nassistant: b",
        type: "conversation",
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraStoreTurnsOffError);
    expect(err).toBeInstanceOf(KaguraError);
    const off = err as KaguraStoreTurnsOffError;
    expect(off.code).toBe("conflict");
    expect(off.details.reason).toBe("store_turns_off");
    expect(off.message).toContain("Nothing was stored.");
  });

  it("updateMemory({ externalId }) throws it too", async () => {
    const server = new FakeServer();
    server.toolResults.update_memory = OFF_REFUSAL;
    const err = await makeClient(server)
      .updateMemory({
        contextId: CTX,
        externalId: "turn-1",
        summary: "Turn",
        content: "c",
        type: "conversation",
      })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraStoreTurnsOffError);
  });

  it("an edit that gives a memory the type conversation while the setting is off throws it", async () => {
    const server = new FakeServer();
    server.toolResults.update_memory = OFF_REFUSAL;
    const err = await makeClient(server)
      .updateMemory({ contextId: CTX, memoryId: "m-1", type: "conversation" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraStoreTurnsOffError);
  });

  it("the type-change refusal while the setting is on stays a validation_error", async () => {
    const server = new FakeServer();
    server.toolResults.update_memory = {
      status: "error",
      error: "validation_error",
      message: "A memory cannot be given the type 'conversation'.",
    };
    const err = await makeClient(server)
      .updateMemory({ contextId: CTX, memoryId: "m-1", type: "conversation" })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraError);
    expect(err).not.toBeInstanceOf(KaguraStoreTurnsOffError);
    expect((err as KaguraError).code).toBe("validation_error");
  });

  it("another conflict stays a plain KaguraError", async () => {
    const server = new FakeServer();
    server.toolResults.remember = {
      ...OFF_REFUSAL,
      reason: "store_turns_changed",
    };
    const err = await makeClient(server)
      .remember({
        contextId: CTX,
        summary: "Turn",
        content: "c",
        type: "conversation",
      })
      .catch((e: unknown) => e);
    expect(err).not.toBeInstanceOf(KaguraStoreTurnsOffError);
    expect((err as KaguraError).details.reason).toBe("store_turns_changed");
  });

  it("is exported from the package entry point", () => {
    expect(sdk.KaguraStoreTurnsOffError).toBe(KaguraStoreTurnsOffError);
  });
});

describe("turning store_turns on is not offered (v0.195.0)", () => {
  it("updateContext({ storeTurns: true }) throws before any request", async () => {
    const server = new FakeServer();
    const client = makeClient(server);
    await expect(
      client.updateContext({
        contextId: CTX,
        storeTurns: true,
      } as unknown as UpdateContextOptions),
    ).rejects.toThrow("storeTurns: true is not supported");
    expect(server.requests).toEqual([]);
  });

  it("setStoreTurns({ enabled: true }) throws before any request", async () => {
    const server = new FakeServer();
    const client = makeClient(server);
    await expect(
      client.setStoreTurns({
        contextId: CTX,
        enabled: true,
      } as unknown as SetStoreTurnsOptions),
    ).rejects.toThrow("enabled: true is not supported");
    expect(server.requests).toEqual([]);
  });

  it("the server's refusal of a turn-on over MCP is a KaguraPermissionError", async () => {
    // What an older SDK sending store_turns=true now gets (permission_denied).
    const server = new FakeServer();
    server.toolResults.update_context = {
      status: "error",
      error: "permission_denied",
      message: "Turn store_turns on in the web UI.",
      reason: "store_turns_web_session",
    };
    const err = await makeClient(server)
      .callRawTool("update_context", { context_id: CTX, store_turns: true })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraPermissionError);
  });
});

describe("the store-turns answer (v0.195.0)", () => {
  it("reads disabled_reason web_session, can_turn_off and notice version 3", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = STATUS_0195;
    const status: StoreTurns = await makeClient(server).getStoreTurns(CTX);
    expect(status).toEqual(STATUS_0195);
    expect(status.disabled_reason).toBe("web_session");
    expect(status.can_turn_off).toBe(true);
    expect(status.notice_version).toBe("3");
  });

  it("the model leaves can_turn_off out when an older server does not send it", () => {
    const { can_turn_off: _dropped, ...older } = STATUS_0195;
    expect(readModel(older, STORE_TURNS, "t")).not.toHaveProperty(
      "can_turn_off",
    );
    expect(readModel(STATUS_0195, STORE_TURNS, "t")).toMatchObject({
      can_turn_off: true,
    });
  });

  it("refuses a can_turn_off that is not a boolean", async () => {
    const server = new FakeServer();
    server.restResults[PATH] = { ...STATUS_0195, can_turn_off: "sometimes" };
    await expect(makeClient(server).getStoreTurns(CTX)).rejects.toThrow(
      "can_turn_off",
    );
  });
});
