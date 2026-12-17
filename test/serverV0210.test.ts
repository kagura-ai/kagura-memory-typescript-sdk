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

import { describe, expect, it } from "vitest";

import {
  KaguraError,
  KaguraNotFoundError,
  KaguraQuotaError,
  KaguraResponseError,
  type RestoreMemoryOptions,
  type RestoreMemoryResult,
} from "../src/index.js";
import { pythonOptionNames } from "../src/client.js";
import { runCli, type CliDeps } from "../src/cli/run.js";
import type { KaguraConfig } from "../src/config.js";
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

  it.each([undefined, "", "   ", 7])(
    "refuses memoryId %o before any request",
    async (memoryId) => {
      const { server, client } = wired();
      const bad = { memoryId } as unknown as RestoreMemoryOptions;
      await expect(client.restoreMemory(bad)).rejects.toThrow(
        "memoryId must be a non-empty string",
      );
      expect(server.requests).toHaveLength(0);
    },
  );

  it("names memory_id under pythonOptionNames", async () => {
    const { client } = wired();
    await expect(
      client.restoreMemory(pythonOptionNames({ memoryId: "" })),
    ).rejects.toThrow("memory_id must be a non-empty string");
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

  it("treats an empty --context-id as absent", async () => {
    const h = cli();
    h.server.toolResults.restore_memory = RESTORED;
    expect(await runCli(["restore", MEM_A, "--context-id", ""], h.deps)).toBe(0);
    expect(h.server.toolCallArgs()).toEqual({ memory_id: MEM_A });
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
