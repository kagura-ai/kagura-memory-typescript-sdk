/**
 * memory-cloud v0.211.0: what reaches this SDK.
 *
 * - `forget` by id (memory-cloud#3235): when the deleted memory's context
 *   is not the call's, the reply carries `context_mismatch
 *   {call_context_id, call_context_name}` — the single form at the top
 *   level next to `context_name`; the `memory_ids` form on each such
 *   deleted row only, never on a skipped row, never at the batch's top
 *   level. Informational: nothing is refused.
 * - `update_memory` in place (`memory_id`, memory-cloud#3237): the
 *   `context_*` fields name the edited memory's own context; when its name
 *   cannot be read after the commit, `context_id` stays and the name and
 *   flags are `null`. The upsert (`external_id`) keeps the call's context.
 * - The by-id forget history event is recorded under the memory's own
 *   context (memory-cloud#3236, server only), and the recall guide's text on
 *   `also_current`, `folded`, equal scores and `target_superseded_by`
 *   (memory-cloud#3234, docs only): nothing for this SDK to read.
 */

import { describe, expect, it } from "vitest";

import {
  KaguraResponseError,
  type ForgetBatchResult,
  type ForgetContextMismatch,
  type ForgetIdResult,
  type ForgetResult,
  type UpdateMemoryResult,
} from "../src/index.js";
import { runCli, type CliDeps } from "../src/cli/run.js";
import type { KaguraConfig } from "../src/config.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CALL_CTX = "c0ffee00-0000-4000-8000-000000000001";
const OWN_CTX = "c0ffee00-0000-4000-8000-000000000002";
const MEM_A = "c0ffee00-0000-4000-8000-00000000000a";
const MEM_B = "c0ffee00-0000-4000-8000-00000000000b";
const MEM_C = "c0ffee00-0000-4000-8000-00000000000c";
const HELP =
  "restore_memory(memory_id) brings a deleted memory back until the purge (default 30 days).";

const MISMATCH: ForgetContextMismatch = {
  call_context_id: CALL_CTX,
  call_context_name: "dev",
};

/** `forget(memory_id=…)` of a memory in another context, as v0.211.0's handler builds it. */
const SINGLE_OTHER = {
  status: "success",
  deleted_count: 1,
  memory_ids: [MEM_A],
  help: HELP,
  context_id: OWN_CTX,
  context_name: "ops",
  context_mismatch: MISMATCH,
};

/** The same delete in the call's context: no `context_mismatch`. */
const SINGLE_SAME = {
  status: "success",
  deleted_count: 1,
  memory_ids: [MEM_A],
  help: HELP,
  context_id: CALL_CTX,
  context_name: "dev",
};

/** `forget(memory_ids=…)`: one row from another context, one from the call's, one skipped. */
const BATCH = {
  status: "success",
  deleted_count: 2,
  memory_ids: [MEM_A, MEM_B],
  results: [
    {
      memory_id: MEM_A,
      status: "deleted",
      context_id: OWN_CTX,
      context_name: "ops",
      context_mismatch: MISMATCH,
    },
    {
      memory_id: MEM_B,
      status: "deleted",
      context_id: CALL_CTX,
      context_name: "dev",
    },
    { memory_id: MEM_C, status: "skipped" },
  ],
  count: 3,
  succeeded: 2,
  skipped: 1,
  failed: 0,
  help: HELP,
  context_id: null,
  context_name: null,
};

function wired(tool: string, reply: unknown) {
  const server = new FakeServer();
  server.toolResults[tool] = reply;
  return { server, client: makeClient(server) };
}

describe("forget by memoryId: context_mismatch (v0.211.0)", () => {
  it("returns the call's context next to context_name when the memory was elsewhere", async () => {
    const { client } = wired("forget", SINGLE_OTHER);
    const reply: ForgetResult = await client.forget({
      contextId: CALL_CTX,
      memoryId: MEM_A,
    });
    expect(reply).toEqual(SINGLE_OTHER);
    expect(reply.context_mismatch).toEqual({
      call_context_id: CALL_CTX,
      call_context_name: "dev",
    });
    expect([reply.context_id, reply.context_name]).toEqual([OWN_CTX, "ops"]);
  });

  it("has none for a delete in the call's context, nor on a server before v0.211.0", async () => {
    const { client } = wired("forget", SINGLE_SAME);
    const reply = await client.forget({ contextId: CALL_CTX, memoryId: MEM_A });
    expect(reply).not.toHaveProperty("context_mismatch");
  });
});

describe("forget by memoryIds: context_mismatch on deleted rows only (v0.211.0)", () => {
  it("types it on the row from another context, not on the others or the top level", async () => {
    const { client } = wired("forget", BATCH);
    const reply: ForgetBatchResult = await client.forget({
      contextId: CALL_CTX,
      memoryIds: [MEM_A, MEM_B, MEM_C],
    });
    expect(reply).toEqual(BATCH);
    const [other, same, skipped] = reply.results as [
      ForgetIdResult,
      ForgetIdResult,
      ForgetIdResult,
    ];
    expect(other.context_mismatch).toEqual(MISMATCH);
    expect(same).not.toHaveProperty("context_mismatch");
    expect(skipped).not.toHaveProperty("context_mismatch");
    expect(reply).not.toHaveProperty("context_mismatch");
  });

  it("reads a call_context_name of null", async () => {
    const nameless = { ...MISMATCH, call_context_name: null };
    const { client } = wired("forget", {
      ...BATCH,
      results: [
        { ...BATCH.results[0], context_mismatch: nameless },
        ...BATCH.results.slice(1),
      ],
    });
    const reply = await client.forget({
      contextId: CALL_CTX,
      memoryIds: [MEM_A, MEM_B, MEM_C],
    });
    expect(reply.results[0]!.context_mismatch).toEqual(nameless);
  });

  it.each([
    ["a string", "dev"],
    ["no call_context_id", { call_context_name: "dev" }],
    ["no call_context_name", { call_context_id: CALL_CTX }],
    ["a null call_context_id", { call_context_id: null, call_context_name: "dev" }],
    [
      "a numeric call_context_name",
      { call_context_id: CALL_CTX, call_context_name: 7 },
    ],
  ])(
    "keeps the reply when a row's context_mismatch is %s (the delete has committed)",
    async (_name, value) => {
      const drifted = {
        ...BATCH,
        results: [
          { ...BATCH.results[0], context_mismatch: value },
          ...BATCH.results.slice(1),
        ],
      };
      const { client } = wired("forget", drifted);
      const reply = await client.forget({
        contextId: CALL_CTX,
        memoryIds: [MEM_A, MEM_B, MEM_C],
      });
      // Returned as sent, as the Python SDK keeps a field its model lacks.
      expect(reply).toEqual(drifted);

      // The CLI prints the model's read of it: null, and exits 0.
      const h = cli();
      h.server.toolResults.forget = drifted;
      expect(
        await runCli(["forget", "--ids", `${MEM_A},${MEM_B},${MEM_C}`], h.deps),
      ).toBe(0);
      const printed = JSON.parse(h.out.join("\n")) as {
        results: Record<string, unknown>[];
        deleted_count: number;
      };
      expect(printed.results[0]!.context_mismatch).toBeNull();
      expect(printed.deleted_count).toBe(2);
    },
  );

  it("has no context_mismatch on a deleted row whose context the server could not tell", async () => {
    const unknown = { memory_id: MEM_A, status: "deleted", context_id: null, context_name: null };
    const { client } = wired("forget", {
      ...BATCH,
      results: [unknown, ...BATCH.results.slice(1)],
    });
    const reply = await client.forget({
      contextId: CALL_CTX,
      memoryIds: [MEM_A, MEM_B, MEM_C],
    });
    expect(reply.results[0]).toEqual(unknown);
    expect("context_mismatch" in reply.results[0]!).toBe(false);
  });

  it("prints no note for a deleted row whose context the server could not tell", async () => {
    const h = cli();
    h.server.toolResults.forget = {
      ...BATCH,
      results: [
        { memory_id: MEM_A, status: "deleted", context_id: null, context_name: null },
        ...BATCH.results.slice(1),
      ],
    };
    expect(await runCli(["forget", "--ids", `${MEM_A},${MEM_B},${MEM_C}`], h.deps)).toBe(0);
    expect(h.err).toEqual([]);
  });

  it("keeps a key a newer server adds to context_mismatch", async () => {
    const wider = { ...MISMATCH, call_context_display_name: "Dev" };
    const { client } = wired("forget", {
      ...BATCH,
      results: [
        { ...BATCH.results[0], context_mismatch: wider },
        ...BATCH.results.slice(1),
      ],
    });
    const reply = await client.forget({
      contextId: CALL_CTX,
      memoryIds: [MEM_A, MEM_B, MEM_C],
    });
    expect(reply.results[0]!.context_mismatch).toEqual(wider);
  });
});

/** The edited memory's context, as v0.211.0 names it on an in-place edit. */
const UPDATED_OTHER = {
  status: "success",
  memory_id: MEM_A,
  operation: "updated",
  re_embedded: false,
  version: 3,
  context_id: OWN_CTX,
  context_name: "ops",
  context_display_name: "Operations",
  context_is_private: false,
  context_is_locked: false,
};

describe("updateMemory in place names the edited memory's context (v0.211.0)", () => {
  it("returns the memory's own context, not the call's", async () => {
    const { server, client } = wired("update_memory", UPDATED_OTHER);
    const reply: UpdateMemoryResult = await client.updateMemory({
      contextId: CALL_CTX,
      memoryId: MEM_A,
      summary: "s",
    });
    expect(reply).toEqual(UPDATED_OTHER);
    expect([
      reply.context_id,
      reply.context_name,
      reply.context_display_name,
    ]).toEqual([OWN_CTX, "ops", "Operations"]);
    // The call still sends its own context; the server edits the memory where it is.
    const call = server.requests.find((r) => r.body?.method === "tools/call")!;
    expect(
      (call.body!.params as { arguments: Record<string, unknown> }).arguments
        .context_id,
    ).toBe(CALL_CTX);
  });

  it("returns context_id with a null name and flags when the server could not read them", async () => {
    const unread = {
      ...UPDATED_OTHER,
      context_name: null,
      context_display_name: null,
      context_is_private: null,
      context_is_locked: null,
    };
    const { client } = wired("update_memory", unread);
    const reply = await client.updateMemory({
      contextId: CALL_CTX,
      memoryId: MEM_A,
      summary: "s",
    });
    expect(reply).toEqual(unread);
    expect(reply.context_id).toBe(OWN_CTX);
  });

  it("keeps the call's context on an upsert by externalId", async () => {
    const upserted = {
      ...UPDATED_OTHER,
      memory_id: MEM_B,
      operation: "upserted",
      context_id: CALL_CTX,
      context_name: "dev",
      context_display_name: "Dev",
    };
    const { server, client } = wired("update_memory", upserted);
    const reply = await client.updateMemory({
      contextId: CALL_CTX,
      externalId: "ext-1",
      summary: "s",
    });
    expect(reply).toEqual(upserted);
    expect(reply.context_id).toBe(CALL_CTX);
    const call = server.requests.find((r) => r.body?.method === "tools/call")!;
    const args = (call.body!.params as { arguments: Record<string, unknown> }).arguments;
    expect([args.context_id, args.external_id]).toEqual([CALL_CTX, "ext-1"]);
  });

  it("prints the reply as sent with update-memory", async () => {
    const h = cli();
    h.server.toolResults.update_memory = UPDATED_OTHER;
    expect(
      await runCli(["update-memory", "-m", MEM_A, "-s", "s"], h.deps),
    ).toBe(0);
    expect(JSON.parse(h.out.join("\n"))).toEqual(UPDATED_OTHER);
  });
});

/** A CLI run against a fake server, with a `.kagura.json` naming the call's context. */
function cli(config: KaguraConfig = { context_id: CALL_CTX, api_key: "k" }) {
  const out: string[] = [];
  const err: string[] = [];
  const server = new FakeServer();
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    loadConfig: () => config,
    makeClient: (o: Record<string, unknown>) => makeClient(server, o),
  } as unknown as CliDeps;
  return { out, err, server, deps };
}

describe("kagura-memory forget prints context_mismatch (v0.211.0)", () => {
  it("prints the single reply as sent, then one note on stderr", async () => {
    const h = cli();
    h.server.toolResults.forget = SINGLE_OTHER;
    expect(await runCli(["forget", "--memory-id", MEM_A], h.deps)).toBe(0);
    expect(JSON.parse(h.out.join("\n"))).toEqual(SINGLE_OTHER);
    expect(h.err).toEqual([
      `Note: the memory was deleted from context ${OWN_CTX}, not from the context this call named ` +
        `(${CALL_CTX}): a forget by id is not limited to that context.`,
    ]);
  });

  it("prints no note for a delete in the call's context", async () => {
    const h = cli();
    h.server.toolResults.forget = SINGLE_SAME;
    expect(await runCli(["forget", "--memory-id", MEM_A], h.deps)).toBe(0);
    expect(h.err).toEqual([]);
  });

  it("prints the rows with context_mismatch in the model's order, and one note", async () => {
    const h = cli();
    h.server.toolResults.forget = BATCH;
    expect(
      await runCli(["forget", "--ids", `${MEM_A},${MEM_B},${MEM_C}`], h.deps),
    ).toBe(0);
    const printed = JSON.parse(h.out.join("\n")) as {
      results: Record<string, unknown>[];
    };
    expect(Object.keys(printed.results[0]!)).toEqual([
      "memory_id",
      "status",
      "error",
      "message",
      "correlation_id",
      "context_id",
      "context_name",
      "context_mismatch",
    ]);
    expect(printed.results[0]!.context_mismatch).toEqual(MISMATCH);
    expect(printed.results[1]).not.toHaveProperty("context_mismatch");
    expect(printed.results[2]).not.toHaveProperty("context_mismatch");
    expect(printed).not.toHaveProperty("context_mismatch");
    expect(h.err).toEqual([
      `Note: 1 deleted memory was in another context than the one this call named (${CALL_CTX}): ` +
        "a forget by id is not limited to that context; context_mismatch is on its row.",
    ]);
  });

  it("counts several rows, and shows no context id that is not a UUID", async () => {
    const h = cli();
    const odd = {
      call_context_id: "not-a-uuid\u001b[2J",
      call_context_name: "dev",
    };
    h.server.toolResults.forget = {
      ...BATCH,
      results: [
        { ...BATCH.results[0], context_mismatch: odd },
        { ...BATCH.results[1], context_id: OWN_CTX, context_mismatch: odd },
        BATCH.results[2],
      ],
    };
    expect(
      await runCli(["forget", "--ids", `${MEM_A},${MEM_B},${MEM_C}`], h.deps),
    ).toBe(0);
    expect(h.err).toEqual([
      "Note: 2 deleted memories were in another context than the one this call named: " +
        "a forget by id is not limited to that context; context_mismatch is on their rows.",
    ]);
  });
});
