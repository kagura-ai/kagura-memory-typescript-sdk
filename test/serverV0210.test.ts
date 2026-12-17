/**
 * memory-cloud v0.203.0 – v0.210.0: what reaches this SDK (#181).
 *
 * - MCP `restore_memory` (v0.208.0, memory-cloud#3216): one memory `forget`
 *   deleted comes back until the purge, without its graph edges. A
 *   `context_id` is a filter only; the connection default never applies.
 *   `restored: false` (it was not deleted) is a normal reply; refusals are
 *   `memory_not_found`, `not_restorable` with `reason`, and the memory cap
 *   (`quota_exceeded`). An older server answers `unknown_tool`.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import {
  KaguraError,
  KaguraNotFoundError,
  KaguraPartialSessionRollbackError,
  KaguraQuotaError,
  KaguraResponseError,
  type ChangesSinceResponse,
  type ForgetBatchResult,
  type ForgetIdResult,
  type ListContextsResponse,
  type RecallAlsoCurrent,
  type RecallResult,
  type SupersedeCandidate,
  type RestoreMemoryOptions,
  type RestoreMemoryResult,
  type SessionRollbackBlocked,
  type SessionRollbackResult,
  type SessionRollbackSummary,
} from "../src/index.js";
import { pythonOptionNames } from "../src/client.js";
import { runCli, type CliDeps } from "../src/cli/run.js";
import type { ResolveAuthOptions } from "../src/auth/resolve.js";
import type { ResolvedAuth } from "../src/auth/types.js";
import { loadConfig, type KaguraConfig } from "../src/config.js";
import { diagnosticBodies } from "./cli/diagnostics.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000002";
const MEM_A = "c0ffee00-0000-4000-8000-00000000000a";

/** `restore_memory`'s reply as memory-cloud v0.210.0's handler builds it. */
const RESTORED = {
  status: "success",
  restored: true,
  memory_id: MEM_A,
  version: 4,
  embedding_status: "pending",
  edges_restored: false,
  note:
    "Searchable once re-embedded. The graph edges the delete removed are not restored. " +
    "An older memory this one superseded may be visible in search results beside it again; " +
    "if a newer memory superseded this one, that link may be gone too and both are visible.",
  help:
    "Relink with create_edge(edge_type='supersedes', source_id=<the newer memory>, " +
    "target_id=<the older one>) where one memory should shadow the other again.",
  session_id: "mcp-session-1",
  context_id: CTX,
  context_name: "dev",
};

const NOT_DELETED = {
  status: "success",
  restored: false,
  memory_id: MEM_A,
  version: 3,
  embedding_status: "completed",
  edges_restored: false,
  note: "This memory is not deleted; nothing changed.",
  context_id: CTX,
  context_name: "dev",
};

function wired(reply: unknown = RESTORED) {
  const server = new FakeServer();
  server.toolResults.restore_memory = reply;
  server.declaredArguments.restore_memory = ["memory_id", "context_id"];
  return { server, client: makeClient(server) };
}

describe("restoreMemory (v0.208.0)", () => {
  it("sends memory_id alone: no context, not even a default one", async () => {
    const { server, client } = wired();
    const reply: RestoreMemoryResult = await client.restoreMemory({
      memoryId: MEM_A,
    });
    expect(server.toolCallArgs()).toEqual({ memory_id: MEM_A });
    expect(reply).toEqual(RESTORED);
    expect(reply.restored).toBe(true);
    expect(reply.context_id).toBe(CTX);
  });

  it("sends contextId as a filter when given", async () => {
    const { server, client } = wired();
    const options: RestoreMemoryOptions = { memoryId: MEM_A, contextId: CTX };
    await client.restoreMemory(options);
    expect(server.toolCallArgs()).toEqual({
      memory_id: MEM_A,
      context_id: CTX,
    });
  });

  it("reads restored: false as a normal reply", async () => {
    const { client } = wired(NOT_DELETED);
    const reply = await client.restoreMemory({ memoryId: MEM_A });
    expect(reply).toEqual(NOT_DELETED);
    expect(reply.restored).toBe(false);
    expect(reply.help).toBeUndefined();
  });

  it.each([undefined, null, 7, [MEM_A]])(
    "refuses a memoryId %o that is not a string before any request",
    async (memoryId) => {
      const { server, client } = wired();
      const bad = { memoryId } as unknown as RestoreMemoryOptions;
      await expect(client.restoreMemory(bad)).rejects.toThrow(/^memoryId must be a string, got /);
      expect(server.requests).toHaveLength(0);
    },
  );

  // As forget({ memoryIds }) and Python's restore_memory: the server parses
  // the id as a UUID (invalid_memory_id_format), so a non-UUID never leaves.
  it.each(["", "   ", "abc", "abc-123-def", `${MEM_A}0`])(
    "refuses memoryId %o that is not a UUID before any request",
    async (memoryId) => {
      const { server, client } = wired();
      await expect(client.restoreMemory({ memoryId })).rejects.toThrow(
        `memoryId is not a memory UUID: ${JSON.stringify(memoryId)}`,
      );
      expect(server.requests).toHaveLength(0);
    },
  );

  it("sends a UUID spelled another way as given", async () => {
    const { server, client } = wired(RESTORED);
    const braced = `{${MEM_A.toUpperCase()}}`;
    await client.restoreMemory({ memoryId: braced });
    expect(server.toolCallArgs()).toEqual({ memory_id: braced });
  });

  it("names memory_id under pythonOptionNames", async () => {
    const { client } = wired();
    await expect(
      client.restoreMemory(pythonOptionNames({ memoryId: "abc" })),
    ).rejects.toThrow('memory_id is not a memory UUID: "abc"');
  });

  it("throws KaguraNotFoundError for memory_not_found", async () => {
    const { client } = wired({
      status: "error",
      error: "memory_not_found",
      message: `Memory not found or you don't have access: ${MEM_A}`,
      help: "changes_since lists the ids of the memories forget deleted (kind forgotten).",
    });
    const err = await client
      .restoreMemory({ memoryId: MEM_A })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraNotFoundError);
    expect((err as KaguraError).code).toBe("memory_not_found");
  });

  it.each([
    "merged_by_sleep",
    "resource_row",
    "author_erased",
    "rolled_back",
    "replaced",
    "turn_not_private",
    "not_forgotten",
  ])("throws a plain KaguraError for not_restorable (%s)", async (reason) => {
    const { client } = wired({
      status: "error",
      error: "not_restorable",
      message: "This memory may not be restored.",
      reason,
      ...(reason === "merged_by_sleep"
        ? {
            help: "rollback_sleep_run(report_id) undoes the Sleep run that merged it.",
          }
        : {}),
    });
    const err = await client
      .restoreMemory({ memoryId: MEM_A })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraError);
    expect((err as Error).constructor).toBe(KaguraError);
    expect((err as KaguraError).code).toBe("not_restorable");
    expect((err as KaguraError).details.reason).toBe(reason);
    expect((err as Error).message).toBe(
      "restore_memory failed (not_restorable): This memory may not be restored.",
    );
  });

  it("throws KaguraQuotaError at the plan's memory limit", async () => {
    const { client } = wired({
      status: "error",
      error: "quota_exceeded",
      message: "Memory limit reached.",
      gate: "quota",
      quota_type: "memories",
      current: 1200,
      limit: 1200,
      current_plan: "free",
      remedies: ["cleanup", "upgrade"],
    });
    const err = await client
      .restoreMemory({ memoryId: MEM_A })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraQuotaError);
    expect((err as KaguraQuotaError).quotaType).toBe("memories");
    expect((err as KaguraQuotaError).current).toBe(1200);
  });

  it("throws KaguraError unknown_tool on a server before v0.208.0", async () => {
    const { client } = wired({
      status: "error",
      error: "unknown_tool",
      message: "Unknown tool: restore_memory",
    });
    const err = await client
      .restoreMemory({ memoryId: MEM_A })
      .catch((e: unknown) => e);
    expect((err as KaguraError).code).toBe("unknown_tool");
  });

  it("refuses a reply without the fields the server always sends", async () => {
    const { client } = wired({ status: "success", memory_id: MEM_A });
    const err = await client
      .restoreMemory({ memoryId: MEM_A })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraResponseError);
    expect((err as Error).message).toContain("RestoreMemoryResult");
  });

  it("keeps a key a newer server adds", async () => {
    const { client } = wired({ ...RESTORED, later: 1 });
    const reply = await client.restoreMemory({ memoryId: MEM_A });
    expect((reply as unknown as Record<string, unknown>).later).toBe(1);
  });
});

/** A CLI run against a fake server, with a `.kagura.json` that names a default context. */
function cli(config: KaguraConfig = { context_id: "ctx-default", api_key: "k" }) {
  const out: string[] = [];
  const err: string[] = [];
  const server = new FakeServer();
  const options: Record<string, unknown>[] = [];
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    loadConfig: () => config,
    makeClient: (o: Record<string, unknown>) => {
      options.push({ ...o });
      return makeClient(server, o);
    },
  } as unknown as CliDeps;
  return { out, err, server, deps, options };
}

describe("kagura-memory restore MEMORY_ID (v0.208.0)", () => {
  it("sends memory_id alone, never the configured context", async () => {
    const h = cli();
    h.server.toolResults.restore_memory = RESTORED;
    expect(await runCli(["restore", MEM_A], h.deps)).toBe(0);
    expect(h.server.toolCallArgs()).toEqual({ memory_id: MEM_A });
    expect(JSON.parse(h.out.join("\n"))).toEqual({
      context_id: CTX,
      context_name: "dev",
      context_display_name: null,
      context_is_private: null,
      context_is_locked: null,
      status: "success",
      restored: true,
      memory_id: MEM_A,
      version: 4,
      embedding_status: "pending",
      edges_restored: false,
      note: RESTORED.note,
      help: RESTORED.help,
      session_id: "mcp-session-1",
    });
    expect(h.err).toEqual([]);
  });

  it("runs without a .kagura.json context", async () => {
    const h = cli({ api_key: "k" });
    h.server.toolResults.restore_memory = NOT_DELETED;
    expect(await runCli(["restore", MEM_A], h.deps)).toBe(0);
    expect(JSON.parse(h.out.join("\n"))).toMatchObject({ restored: false, help: null });
  });

  it("sends --context-id as the filter", async () => {
    const h = cli();
    h.server.toolResults.restore_memory = RESTORED;
    expect(await runCli(["restore", MEM_A, "-c", CTX], h.deps)).toBe(0);
    expect(h.server.toolCallArgs()).toEqual({ memory_id: MEM_A, context_id: CTX });
  });

  // The flag is a filter: an empty one is sent, and the server refuses it,
  // rather than being dropped and restoring the memory in any context.
  it.each([["-c"], ["--context-id"]])("sends an empty %s, and exits 1 on the refusal", async (flag) => {
    const h = cli();
    h.server.toolResults.restore_memory = {
      status: "error",
      error: "invalid_context_id_format",
      message: "Invalid context_id format: ''",
    };
    expect(await runCli(["restore", MEM_A, flag, ""], h.deps)).toBe(1);
    expect(h.server.toolCallArgs()).toEqual({ memory_id: MEM_A, context_id: "" });
    expect(h.out).toEqual([]);
    expect(h.err.join("\n")).toContain("restore_memory failed (invalid_context_id_format)");
  });

  it("needs MEMORY_ID (exit 2)", async () => {
    const h = cli();
    expect(await runCli(["restore"], h.deps)).toBe(2);
    expect(diagnosticBodies(h.err)).toContain("Error: Missing argument 'MEMORY_ID'.");
    expect(h.server.requests).toHaveLength(0);
  });

  it("refuses a second argument (exit 2)", async () => {
    const h = cli();
    expect(await runCli(["restore", MEM_A, "extra"], h.deps)).toBe(2);
    expect(h.server.requests).toHaveLength(0);
  });

  it("prints a refusal as forget does (exit 1)", async () => {
    const h = cli();
    h.server.toolResults.restore_memory = {
      status: "error",
      error: "not_restorable",
      message: "This memory was removed by a session rollback, not by forget.",
      reason: "rolled_back",
    };
    expect(await runCli(["restore", MEM_A], h.deps)).toBe(1);
    expect(h.out).toEqual([]);
    expect(h.err.join("\n")).toContain(
      "restore_memory failed (not_restorable): This memory was removed by a session rollback, not by forget.",
    );
  });

  it("is listed in the root help, and forget's help points to it", async () => {
    const root = cli();
    expect(await runCli(["--help"], root.deps)).toBe(0);
    expect(root.out.join("\n")).toMatch(/^ {2}restore\s+Bring back one memory forget deleted \(server v0\.208\.0\+\)\.$/m);
    const forget = cli();
    expect(await runCli(["forget", "--help"], forget.deps)).toBe(0);
    expect(forget.out.join("\n").replace(/\s+/g, " ")).toContain(
      "kagura-memory restore MEMORY_ID brings one back (server v0.208.0+)",
    );
  });
});

const SESSION = "mcp-session-1";
const MEM_B = "c0ffee00-0000-4000-8000-00000000000b";

/** `rollback_session`'s `blocked` block (memory-cloud v0.209.0, #3223). */
const BLOCKED: SessionRollbackBlocked = {
  cause: "memory_limit",
  count: 1,
  current: 1200,
  limit: 1200,
  remedies: ["cleanup", "upgrade"],
};

/** A real run's `summary` with the two keys v0.209.0 adds. */
const BLOCKED_SUMMARY = {
  forgotten: 0,
  restored: 0,
  updated_restored: 0,
  skipped: 0,
  failed: 0,
  chunks_requeued: 0,
  points_requeued: 0,
  skipped_items: [],
  blocked: 1,
  blocked_items: [{ memory_id: MEM_B, kind: "forgotten", cause: "memory_limit" }],
  errors: [],
};

function rollbackWired(reply: unknown) {
  const server = new FakeServer();
  server.toolResults.rollback_session = reply;
  return { server, client: makeClient(server) };
}

describe("rollbackSession blocked (v0.209.0)", () => {
  it("reads status blocked with the block and the summary counters", async () => {
    const reply = {
      status: "blocked",
      dry_run: false,
      rollback_status: "in_progress",
      summary: BLOCKED_SUMMARY,
      totals: { forgotten: 0, restored: 0, calls: 1 },
      blocked: BLOCKED,
      session_id: SESSION,
      events: 0,
      remaining: 1,
      rollback_id: 7,
      context_id: CTX,
      context_name: "dev",
      help: "1 forgotten memory was not restored: the workspace is at its memory limit (1200/1200).",
    };
    const { client } = rollbackWired(reply);
    const result: SessionRollbackResult = await client.rollbackSession({
      contextId: CTX,
      sessionId: SESSION,
      dryRun: false,
    });
    expect(result).toEqual(reply);
    expect(result.status).toBe("blocked");
    expect(result.blocked).toEqual(BLOCKED);
    const summary: SessionRollbackSummary = result.summary!;
    expect(summary.blocked).toBe(1);
    expect(summary.blocked_items).toEqual(BLOCKED_SUMMARY.blocked_items);
  });

  it("reads a dry run's blocked forecast, plan.blocked and a blocked item", async () => {
    const reply = {
      status: "dry_run",
      dry_run: true,
      plan: { forget: 0, restore: 0, unforget: 0, skip: 0, blocked: 1 },
      items: [{ memory_id: MEM_B, kind: "forgotten", action: "blocked", cause: "memory_limit" }],
      blocked: BLOCKED,
      session_id: SESSION,
      events: 1,
      remaining: 0,
    };
    const { client } = rollbackWired(reply);
    const result = await client.rollbackSession({ contextId: CTX, sessionId: SESSION });
    expect(result.plan?.blocked).toBe(1);
    expect(result.items?.[0]?.action).toBe("blocked");
    expect(result.blocked?.count).toBe(1);
  });

  it("reads in_progress with a block while other work remains", async () => {
    const { client } = rollbackWired({
      status: "in_progress",
      dry_run: false,
      summary: { ...BLOCKED_SUMMARY, forgotten: 3 },
      blocked: BLOCKED,
      session_id: SESSION,
      events: 3,
      remaining: 40,
    });
    const result = await client.rollbackSession({ contextId: CTX, sessionId: SESSION, dryRun: false });
    expect(result.status).toBe("in_progress");
    expect(result.blocked?.limit).toBe(1200);
  });

  it("leaves blocked absent when the server does not send it", async () => {
    const { client } = rollbackWired({ status: "rolled_back", dry_run: false, session_id: SESSION });
    const result = await client.rollbackSession({ contextId: CTX, sessionId: SESSION, dryRun: false });
    expect(result.blocked).toBeUndefined();
  });

  it("reads a block without current, limit or remedies", async () => {
    const { client } = rollbackWired({
      status: "blocked",
      dry_run: false,
      blocked: { cause: "memory_limit", count: 2 },
    });
    const result = await client.rollbackSession({ contextId: CTX, sessionId: SESSION, dryRun: false });
    expect(result.blocked).toEqual({ cause: "memory_limit", count: 2 });
  });

  it("refuses a block it cannot read", async () => {
    const { client } = rollbackWired({ status: "blocked", dry_run: false, blocked: { count: "many" } });
    const err = await client
      .rollbackSession({ contextId: CTX, sessionId: SESSION, dryRun: false })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraResponseError);
  });

  it("puts the block on a partial_rollback error", async () => {
    const { client } = rollbackWired({
      status: "error",
      error: "partial_rollback",
      message: "Rollback finished this call with 1 failed item(s); summary shows what was reversed.",
      retryable: true,
      rollback_status: "partial",
      summary: { ...BLOCKED_SUMMARY, failed: 1, errors: ["Memory x (restore) failed: db"] },
      totals: { failed: 1, calls: 1 },
      blocked: BLOCKED,
      remaining: 2,
      rollback_id: 7,
    });
    const err = await client
      .rollbackSession({ contextId: CTX, sessionId: SESSION, dryRun: false })
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(KaguraPartialSessionRollbackError);
    const partial = err as KaguraPartialSessionRollbackError;
    expect(partial.blocked).toEqual(BLOCKED);
    expect(partial.sessionSummary?.blocked).toBe(1);
  });

  it.each([
    ["absent", {}],
    ["unreadable", { blocked: { count: "many" } }],
  ])("leaves a partial_rollback error's block null when %s", async (_label, extra) => {
    const { client } = rollbackWired({
      status: "error",
      error: "partial_rollback",
      message: "failed",
      summary: { failed: 1, errors: ["x"] },
      ...extra,
    });
    const err = (await client
      .rollbackSession({ contextId: CTX, sessionId: SESSION, dryRun: false })
      .catch((e: unknown) => e)) as KaguraPartialSessionRollbackError;
    expect(err).toBeInstanceOf(KaguraPartialSessionRollbackError);
    expect(err.blocked).toBeNull();
    expect(err.sessionSummary?.failed).toBe(1);
  });

  it("takes the block as a constructor option", () => {
    const err = new KaguraPartialSessionRollbackError("x", { blocked: BLOCKED });
    expect(err.blocked).toEqual(BLOCKED);
    expect(new KaguraPartialSessionRollbackError("x").blocked).toBeNull();
  });
});

const CTX_2 = "c0ffee00-0000-4000-8000-000000000003";
const FORGET_HELP =
  "restore_memory(memory_id) brings a deleted memory back until the purge (default 30 days), " +
  "without its graph edges.";

/** `forget(memory_ids=...)` over two contexts, as memory-cloud v0.209.0 answers it. */
const MIXED_FORGET = {
  status: "success",
  deleted_count: 2,
  memory_ids: [MEM_A, MEM_B],
  results: [
    { memory_id: MEM_A, status: "deleted", context_id: CTX, context_name: "dev" },
    { memory_id: MEM_B, status: "deleted", context_id: CTX_2, context_name: "ops" },
    { memory_id: "c0ffee00-0000-4000-8000-00000000000c", status: "skipped" },
  ],
  count: 3,
  succeeded: 2,
  skipped: 1,
  failed: 0,
  help: FORGET_HELP,
  context_id: null,
  context_name: null,
};

describe("forget names each deleted memory's context (v0.209.0)", () => {
  it("types the per-row pair and a null top-level pair over several contexts", async () => {
    const server = new FakeServer();
    server.toolResults.forget = MIXED_FORGET;
    const reply: ForgetBatchResult = await makeClient(server).forget({
      contextId: CTX,
      memoryIds: [MEM_A, MEM_B, "c0ffee00-0000-4000-8000-00000000000c"],
    });
    expect(reply).toEqual(MIXED_FORGET);
    const row: ForgetIdResult = reply.results[1]!;
    expect([row.context_id, row.context_name]).toEqual([CTX_2, "ops"]);
    expect(reply.results[2]!.context_id).toBeUndefined();
    expect([reply.context_id, reply.context_name]).toEqual([null, null]);
    expect(reply.help).toBe(FORGET_HELP);
  });

  it("prints the rows' contexts and help with forget --ids", async () => {
    const h = cli();
    h.server.toolResults.forget = MIXED_FORGET;
    expect(await runCli(["forget", "--ids", `${MEM_A},${MEM_B}`], h.deps)).toBe(0);
    const printed = JSON.parse(h.out.join("\n")) as Record<string, unknown>;
    const unset = { error: null, message: null, correlation_id: null };
    expect(printed.results).toEqual(MIXED_FORGET.results.map((row) => ({ ...unset, ...row })));
    // The model's order: the row's own keys, then its context.
    expect(Object.keys((printed.results as object[])[0]!)).toEqual([
      "memory_id",
      "status",
      "error",
      "message",
      "correlation_id",
      "context_id",
      "context_name",
    ]);
    expect(printed.help).toBe(FORGET_HELP);
    expect([printed.context_id, printed.context_name]).toEqual([null, null]);
  });

  it("prints a reply from before v0.208.0 as before", async () => {
    const h = cli();
    const { help: _help, ...older } = MIXED_FORGET;
    h.server.toolResults.forget = {
      ...older,
      results: MIXED_FORGET.results.map(({ memory_id, status }) => ({ memory_id, status })),
    };
    expect(await runCli(["forget", "--ids", `${MEM_A},${MEM_B}`], h.deps)).toBe(0);
    const printed = JSON.parse(h.out.join("\n")) as Record<string, unknown>;
    expect(printed).not.toHaveProperty("help");
    expect((printed.results as Record<string, unknown>[])[0]).toEqual({
      memory_id: MEM_A,
      status: "deleted",
      error: null,
      message: null,
      correlation_id: null,
    });
  });
});

describe("changesSince lists restored in every lane (v0.208.0)", () => {
  const reply = {
    status: "success",
    // The restore clears the tombstone, so the plain lane keeps no
    // `forgotten` event for the memory.
    changes: [
      { memory_id: MEM_B, kind: "forgotten", at: "2026-12-17T01:00:00Z" },
      { memory_id: MEM_A, kind: "restored", at: "2026-12-17T02:00:00Z", summary: "Deploy runbook" },
    ],
    count: 2,
    has_more: false,
    next_cursor: null,
    since: "2026-12-17T00:00:00Z",
    until: "2026-12-18T00:00:00Z",
    context_id: CTX,
  };

  it("sends kinds restored without sessionId or byMe and reads the event", async () => {
    const server = new FakeServer();
    server.toolResults.changes_since = reply;
    const page: ChangesSinceResponse = await makeClient(server).changesSince({
      contextId: CTX,
      since: "2026-12-17",
      kinds: ["forgotten", "restored"],
    });
    expect(server.toolCallArgs()).toEqual({
      context_id: CTX,
      since: "2026-12-17",
      kinds: ["forgotten", "restored"],
    });
    expect(page.changes.map((c) => c.kind)).toEqual(["forgotten", "restored"]);
  });

  it("names restored in kagura-memory changes --help", async () => {
    const h = cli();
    expect(await runCli(["changes", "--help"], h.deps)).toBe(0);
    const text = h.out.join("\n").replace(/\s+/g, " ");
    expect(text).toContain("forgotten and restored (server v0.208.0+)");
    expect(text).toContain("created,updated,superseded,forgotten,restored");
  });
});

describe("recall row annotations (v0.207.0 – v0.209.0)", () => {
  /** A compact row marked `also_current`, as `_add_also_current` places it. */
  const ALSO: RecallAlsoCurrent = {
    memory_ids: [MEM_B],
    dates: ["2026-11-02"],
    own_date: "2026-12-01",
    hint: "Two memories read as current for one fact: keep the one whose date holds now.",
  };

  it("types also_current, its #3228 dates and the candidate's chain fields", async () => {
    const reply = {
      confidence: { level: "high", result_count: 2, rationale: "x" },
      status: "success",
      results: [
        {
          memory_id: MEM_A,
          summary: "Deploys run on Fridays",
          also_current: ALSO,
          type: "fact",
          importance: 0.5,
          score: 0.9,
          created_at: "2026-12-01T00:00:00Z",
          updated_at: null,
          supersede_candidate: {
            memory_id: MEM_B,
            summary: "Deploys run on Thursdays",
            similarity: 0.93,
            target_superseded_by: "c0ffee00-0000-4000-8000-00000000000c",
          },
        },
        {
          memory_id: MEM_B,
          summary: "Deploys run on Thursdays",
          type: "fact",
          supersede_candidate: {
            memory_id: MEM_A,
            summary: "Deploys run on Fridays",
            similarity: 0.93,
            already_current: true,
          },
        },
      ],
      count: 2,
    };
    const server = new FakeServer();
    server.toolResults.recall = reply;
    const page = await makeClient(server).recall({ contextId: CTX, query: "deploy" });
    const row: RecallResult = page.results[0]!;
    expect(row.also_current).toEqual(ALSO);
    const replaced: SupersedeCandidate = row.supersede_candidate!;
    expect(replaced.target_superseded_by).toBe("c0ffee00-0000-4000-8000-00000000000c");
    expect(page.results[1]!.supersede_candidate?.already_current).toBe(true);
  });

  it("reads a v0.208.0 also_current without dates or own_date", async () => {
    const older: RecallAlsoCurrent = {
      memory_ids: [MEM_B],
      hint: "Two memories read as current for one fact.",
    };
    const server = new FakeServer();
    server.toolResults.recall = {
      confidence: { level: "high", result_count: 1, rationale: "x" },
      status: "success",
      results: [
        {
          memory_id: MEM_A,
          summary: "Deploys run on Fridays",
          also_current: older,
          type: "fact",
          importance: 0.5,
          score: 0.9,
        },
      ],
      count: 1,
    };
    const page = await makeClient(server).recall({ contextId: CTX, query: "deploy" });
    const mark = page.results[0]!.also_current!;
    expect(mark).toEqual(older);
    expect(mark.dates).toBeUndefined();
    expect(mark.own_date).toBeUndefined();
  });
});

describe("update_memory accept refusals (v0.207.0)", () => {
  async function accept(reply: Record<string, unknown>) {
    const server = new FakeServer();
    server.toolResults.update_memory = reply;
    return (await makeClient(server)
      .updateMemory({ contextId: CTX, memoryId: MEM_A, acceptSupersedeCandidate: true })
      .catch((e: unknown) => e)) as KaguraError;
  }

  it("throws target_superseded with the current memory", async () => {
    const err = await accept({
      status: "error",
      error: "target_superseded",
      message: "The suggested memory is already replaced.",
      target_superseded_by: MEM_B,
      help: "reference() both memories.",
    });
    expect(err).toBeInstanceOf(KaguraError);
    expect(err.code).toBe("target_superseded");
    expect(err.details.target_superseded_by).toBe(MEM_B);
  });

  it("throws target_superseded with already_current", async () => {
    const err = await accept({
      status: "error",
      error: "target_superseded",
      message: "The suggested memory is already replaced.",
      already_current: true,
    });
    expect(err.details.already_current).toBe(true);
  });

  it("throws the retryable supersede_target_busy", async () => {
    const err = await accept({
      status: "error",
      error: "supersede_target_busy",
      message: "Another write holds the suggested memory.",
      retryable: true,
      help: "Send the same update_memory call again in a moment.",
    });
    expect(err.code).toBe("supersede_target_busy");
    expect(err.retryable).toBe(true);
  });
});

describe("list_contexts matched (v0.207.0)", () => {
  it("types the filter's match count", async () => {
    const server = new FakeServer();
    server.toolResults.list_contexts = {
      status: "success",
      contexts: [{ id: CTX, name: "dev", is_private: true, is_locked: false, last_used_at: null }],
      count: 9,
      matched: 3,
      total: 1,
      has_more: true,
      next_cursor: "c1",
    };
    const reply: ListContextsResponse = await makeClient(server).listContexts({
      nameContains: "de",
      limit: 1,
    });
    expect(reply.matched).toBe(3);
    expect(reply.count).toBe(9);
  });
});

describe("write lints (v0.207.0 – v0.209.0)", () => {
  it("passes the new lint codes through", async () => {
    const lint = [
      { code: "supersede_sibling", hint: "x", subject: MEM_B },
      { code: "observed_at_no_offset", hint: "x", subject: "2026-12-17T09:00:00Z" },
      { code: "supersedes_shorter", hint: "x", subject: MEM_B },
      { code: "event_unresolved", hint: "event_unresolved: unknown_phrase.", subject: "来週末" },
    ];
    const server = new FakeServer();
    server.toolResults.remember = { status: "success", memory_id: MEM_A, scope: "context", lint };
    const reply = await makeClient(server).remember({
      contextId: CTX,
      summary: "週末にデプロイする",
      content: "c",
      details: { event_phrase: "来週末" },
      observedAt: "2026-12-17",
    });
    expect(reply.lint).toEqual(lint);
    // A Japanese phrase goes as stated, with observed_at as a date alone.
    expect(server.toolCallArgs()).toMatchObject({
      details: { event_phrase: "来週末" },
      observed_at: "2026-12-17",
    });
  });
});

describe("kagura-memory bootstrap --notices off (python-sdk#349)", () => {
  const BOOT = { status: "success", context: { id: CTX, name: "dev" }, components: {} };

  /** A run whose credential chain resolves to `resolved`, recording what it was asked. */
  function noticesRun(config: KaguraConfig, resolved: ResolvedAuth | Error) {
    const h = cli(config);
    h.server.toolResults.bootstrap = BOOT;
    const asked: ResolveAuthOptions[] = [];
    (h.deps as unknown as { resolveAuth: (o: ResolveAuthOptions) => ResolvedAuth }).resolveAuth = (o) => {
      asked.push(o);
      if (resolved instanceof Error) throw resolved;
      return resolved;
    };
    return { ...h, asked };
  }

  /** The URL of every MCP request the run sent. */
  const urls = (server: FakeServer) => [...new Set(server.requests.map((r) => r.url))];

  it("puts notices=off on a .kagura.json key's own URL", async () => {
    const config = { api_key: "k-file", mcp_url: "https://file.test/mcp", context_id: CTX };
    const h = noticesRun(config, {
      kind: "static",
      apiKey: "k-file",
      mcpUrl: "https://file.test/mcp",
      source: "explicit",
    });
    expect(await runCli(["bootstrap", "--notices", "off"], h.deps)).toBe(0);
    expect(h.asked).toEqual([{ apiKey: "k-file", mcpUrl: "https://file.test/mcp", profile: null }]);
    expect(h.options).toEqual([{ apiKey: "k-file", mcpUrl: "https://file.test/mcp?notices=off" }]);
    expect(urls(h.server)).toEqual(["https://file.test/mcp?notices=off"]);
    expect(h.server.toolCallArgs()).toEqual({ context_id: CTX });
  });

  it("puts notices=off on the KAGURA_API_KEY source's URL", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kagura-notices-"));
    try {
      const config = loadConfig({
        cwd: tmp,
        home: tmp,
        env: { KAGURA_API_KEY: "k-env", KAGURA_MCP_URL: "https://env.test/mcp", KAGURA_CONTEXT_ID: CTX },
      });
      const h = noticesRun(config, { kind: "static", apiKey: "k-env", mcpUrl: "https://env.test/mcp/", source: "env" });
      expect(await runCli(["bootstrap", "--notices", "OFF "], h.deps)).toBe(0);
      // An environment fallback forwards no options, so the chain decides.
      expect(h.asked).toEqual([{ apiKey: null, mcpUrl: null, profile: null }]);
      expect(h.options).toEqual([{ mcpUrl: "https://env.test/mcp?notices=off" }]);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("puts notices=off on an OAuth profile's URL, keeping its query", async () => {
    const h = noticesRun(
      { context_id: CTX },
      {
        kind: "oauth",
        oauth: { getAuthHeader: async () => "Bearer t" },
        mcpUrl: "https://oauth.test/mcp/w/ws-1?profile=core&notices=on",
        workspaceId: "ws-1",
      },
    );
    expect(await runCli(["bootstrap", "--notices", "off", "--since", "1d"], h.deps)).toBe(0);
    expect(h.options).toEqual([{ mcpUrl: "https://oauth.test/mcp/w/ws-1?profile=core&notices=off" }]);
  });

  it("changes nothing without the option", async () => {
    const h = noticesRun({ api_key: "k", context_id: CTX }, new Error("not called"));
    expect(await runCli(["bootstrap"], h.deps)).toBe(0);
    expect(h.asked).toEqual([]);
    expect(h.options).toEqual([{ apiKey: "k" }]);
  });

  it("refuses another value before any request (exit 2)", async () => {
    const h = noticesRun({ api_key: "k", context_id: CTX }, new Error("not called"));
    expect(await runCli(["bootstrap", "--notices", "on"], h.deps)).toBe(2);
    expect(diagnosticBodies(h.err)).toContain("Error: Invalid value for '--notices': notices must be 'off', got 'on'");
    expect(h.asked).toEqual([]);
    expect(h.server.requests).toHaveLength(0);
  });

  it("reports a credential chain that resolves nothing (exit 1)", async () => {
    const h = noticesRun({ context_id: CTX }, new Error("No credentials found."));
    expect(await runCli(["bootstrap", "--notices", "off"], h.deps)).toBe(1);
    expect(h.err.join("\n")).toContain("No credentials found.");
    expect(h.server.requests).toHaveLength(0);
  });

  it("documents the option in --help", async () => {
    const h = cli();
    expect(await runCli(["bootstrap", "--help"], h.deps)).toBe(0);
    const text = h.out.join("\n").replace(/\s+/g, " ");
    expect(text).toContain("--notices off");
    expect(text).toContain("server v0.161.0+");
  });
});
