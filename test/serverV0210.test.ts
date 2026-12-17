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
