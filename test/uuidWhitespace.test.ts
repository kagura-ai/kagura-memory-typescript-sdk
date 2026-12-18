/**
 * An id padded with whitespace, at every SDK caller that checks an id
 * locally before sending it. The Python SDK reads ids with `uuid.UUID`,
 * which does not trim: `forget(memory_ids=)` and `restore_memory`
 * (`_checked_memory_ids`, `_checked_memory_id`) refuse a padded id and
 * send the others as given; `AgentsClient.bootstrap` (`normalize_uuid`)
 * refuses it and sends the canonical form. This SDK does the same, and
 * otherwise reads an id as `uuid.UUID` does (`pyCompat.ts`).
 */

import { describe, expect, it } from "vitest";

import { AgentsClient } from "../src/agentsClient.js";
import { FakeRest, FakeServer, makeClient } from "./fakeServer.js";

const ID = "c0ffee00-0000-4000-8000-00000000000a";
const OTHER = "c0ffee00-0000-4000-8000-00000000000b";
const CTX = "c0ffee00-0000-4000-8000-000000000002";

const PADDED = [
  ` ${ID}`,
  `${ID} `,
  `\t${ID}`,
  `${ID}\n`,
  ` ${ID.replace(/-/g, "")} `,
  ` ${ID}`,
];

/** Spellings `uuid.UUID` reads (so the server does), checked against Python 3.12. */
const PYTHON_READS = [
  ID.toUpperCase(),
  `{${ID}}`,
  `urn:uuid:${ID}`,
  ID.replace(/-/g, ""),
];

function mcp(tool: string, reply: unknown) {
  const server = new FakeServer();
  server.toolResults[tool] = reply;
  return { server, client: makeClient(server) };
}

function toolArgs(server: FakeServer): Record<string, unknown>[] {
  return server.requests
    .filter((r) => r.body?.method === "tools/call")
    .map(
      (r) =>
        (r.body?.params as { arguments: Record<string, unknown> }).arguments,
    );
}

const FORGET_OK = {
  status: "success",
  deleted_count: 1,
  memory_ids: [ID],
  results: [
    {
      memory_id: ID,
      status: "deleted",
      context_id: CTX,
      context_name: "notes",
    },
  ],
  count: 1,
  succeeded: 1,
  skipped: 0,
  failed: 0,
};

const RESTORED = {
  status: "success",
  restored: true,
  memory_id: ID,
  version: 2,
  embedding_status: "pending",
  edges_restored: false,
  note: "Searchable once re-embedded.",
};

describe("forget({ memoryIds })", () => {
  it.each(PADDED)(
    "refuses the padded id %j before any request",
    async (padded) => {
      const { server, client } = mcp("forget", FORGET_OK);
      await expect(
        client.forget({ contextId: CTX, memoryIds: [OTHER, padded] }),
      ).rejects.toThrow("memoryIds[1] is not a memory UUID");
      expect(server.requests).toHaveLength(0);
    },
  );

  it.each(PYTHON_READS)("sends %j as given", async (spelled) => {
    const { server, client } = mcp("forget", FORGET_OK);
    await client.forget({ contextId: CTX, memoryIds: [spelled] });
    expect(toolArgs(server)).toEqual([
      { context_id: CTX, memory_ids: [spelled] },
    ]);
  });

  it("still counts two spellings of one id as a repeat", async () => {
    const { server, client } = mcp("forget", FORGET_OK);
    await expect(
      client.forget({
        contextId: CTX,
        memoryIds: [ID, `{${ID.toUpperCase()}}`],
      }),
    ).rejects.toThrow(`memoryIds lists ${ID} more than once`);
    expect(server.requests).toHaveLength(0);
  });
});

describe("restoreMemory", () => {
  it.each(PADDED)(
    "refuses the padded id %j before any request",
    async (padded) => {
      const { server, client } = mcp("restore_memory", RESTORED);
      await expect(client.restoreMemory({ memoryId: padded })).rejects.toThrow(
        `memoryId is not a memory UUID: ${JSON.stringify(padded)}`,
      );
      expect(server.requests).toHaveLength(0);
    },
  );

  it.each(PYTHON_READS)("sends %j as given", async (spelled) => {
    const { server, client } = mcp("restore_memory", RESTORED);
    await client.restoreMemory({ memoryId: spelled });
    expect(toolArgs(server)).toEqual([{ memory_id: spelled }]);
  });
});

describe("AgentsClient.bootstrap", () => {
  function agents() {
    const server = new FakeRest();
    server.body = JSON.stringify({ status: "success", components: {} });
    return {
      server,
      client: new AgentsClient({
        apiKey: "k",
        baseUrl: "https://x.test",
        fetch: server.fetch,
      }),
    };
  }

  it.each(PADDED)(
    "refuses the padded agentId %j before any request",
    async (padded) => {
      const { server, client } = agents();
      await expect(client.bootstrap({ agentId: padded })).rejects.toThrow(
        `agentId must be a UUID, got ${JSON.stringify(padded)}`,
      );
      expect(server.requests).toHaveLength(0);
    },
  );

  it.each(PYTHON_READS)("sends %j in its canonical form", async (spelled) => {
    const { server, client } = agents();
    await client.bootstrap({ agentId: spelled });
    expect(server.requests[0]!.url).toBe(
      `https://x.test/api/v1/agents/${ID}/bootstrap`,
    );
  });
});
