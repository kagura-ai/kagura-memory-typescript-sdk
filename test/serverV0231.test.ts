/**
 * memory-cloud v0.226.0 – v0.231.0: date bounds and more fields on the REST
 * memory list, the measurement count of a memory, and the strict tool view.
 *
 * - `GET /api/v1/memory/list` date bounds and row fields (memory-cloud#3376).
 * - `measurement_count` on `recall`, `reference` and `list` (memory-cloud#3372).
 * - `?strict=1` on the MCP URL (memory-cloud#3363).
 * - `update_context` on a feed-managed context (memory-cloud#3367).
 * - `replayed: false` on a first write (memory-cloud#3351).
 *
 * Every reply below is shaped as the server at `v0.231.0` sends it.
 */

import { describe, expect, it } from "vitest";

import { runCli, type CliDeps } from "../src/cli/run.js";
import { mcpUrlWithQuery } from "../src/http.js";
import {
  KaguraConnectionError,
  KaguraError,
  KaguraPermissionError,
  type ListMemoriesOptions,
  type MemoryListItem,
} from "../src/index.js";
import { runProxy } from "../src/mcp/run.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const MEM = "c0ffee00-0000-4000-8000-00000000000a";
const OBS = "c0ffee00-0000-4000-8000-0000000000b1";
const LIST = "/api/v1/memory/list";

const OLD_ROW = {
  id: MEM,
  summary: "Morning check",
  type: "note",
  scope: "persistent",
  importance: 0.6,
  created_at: "2026-03-10T08:00:00Z",
  updated_at: "2026-03-10T08:00:00Z",
  location: null,
  observed_at: "2026-03-10",
  source_ref: "msrc_0123456789ABCDEFGHijkl",
};
const ROW = {
  ...OLD_ROW,
  event_start: null,
  event_end: null,
  tags: ["health", "morning"],
  context_id: CTX,
  delivery_mode: "on_recall",
  measurement_count: 2,
};

const STRICT = {
  status: "error",
  error: "permission_denied",
  message:
    "This tool is not in this connection's tool list, and the connection's URL sets strict=1: only listed tools can be called.",
  error_code: "MCP-STRICT-001",
  help: "Call a tool that tools/list returns. To use another one, the person who configured this connection adds it to the MCP URL (profile=, tools= or add_tools=) or removes strict=1.",
};

const BOUNDS = ["created_after", "created_before", "observed_after", "observed_before", "event_after", "event_before"];

function wired(tool: string, reply: unknown, options: Record<string, unknown> = {}) {
  const server = new FakeServer();
  server.toolResults[tool] = reply;
  return { server, client: makeClient(server, options) };
}

/** A server whose memory list answers `rows`. */
function listing(...rows: unknown[]) {
  const server = new FakeServer();
  server.restResults[LIST] = { memories: rows, total: rows.length, has_more: false };
  return { server, client: makeClient(server) };
}

const lastUrl = (server: FakeServer) => new URL(server.requests.at(-1)!.url);

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
}

async function cli(server: FakeServer, argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    loadConfig: () => ({ api_key: "k", context_id: CTX }),
    makeClient: (o: Record<string, unknown>) => makeClient(server, o),
  } as unknown as CliDeps;
  const code = await runCli(argv, deps);
  return { code, err: err.join("\n"), out: out.join("\n") };
}

describe("listMemories date bounds (memory-cloud#3376)", () => {
  it("sends the six bounds by their wire names, a string as given and a Date as its instant", async () => {
    const { server, client } = listing();
    await client.listMemories({
      contextId: CTX,
      createdAfter: "2026-03-01",
      createdBefore: new Date(Date.UTC(2026, 3, 1)),
      observedAfter: "2026-03-01T00:00:00+09:00",
      observedBefore: "2026-03-31T00:00:00",
      eventAfter: new Date(Date.UTC(2026, 2, 1, 12, 30)),
      eventBefore: "2026-04-01",
    });
    const url = lastUrl(server);
    expect(url.pathname).toBe(LIST);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      limit: "50",
      offset: "0",
      context_id: CTX,
      created_after: "2026-03-01",
      created_before: "2026-04-01T00:00:00.000Z",
      observed_after: "2026-03-01T00:00:00+09:00",
      observed_before: "2026-03-31T00:00:00",
      event_after: "2026-03-01T12:30:00.000Z",
      event_before: "2026-04-01",
    });
    // A bare `+` in a query is a space on the server.
    expect(server.requests.at(-1)!.url).toContain("observed_after=2026-03-01T00%3A00%3A00%2B09%3A00");
  });

  it.each([
    [{}],
    [{ createdAfter: undefined, createdBefore: undefined, observedAfter: undefined }],
    [{ observedBefore: null, eventAfter: null, eventBefore: null, createdAfter: null }],
  ])("sends none of them for %j", async (options) => {
    const { server, client } = listing();
    await client.listMemories({ contextId: CTX, ...options } as ListMemoriesOptions);
    for (const name of BOUNDS) expect(lastUrl(server).searchParams.has(name)).toBe(false);
  });

  it("leaves a blank or unreadable string to the server", async () => {
    const { server, client } = listing();
    await client.listMemories({ createdAfter: "", eventBefore: "7d" });
    expect(lastUrl(server).searchParams.get("created_after")).toBe("");
    expect(lastUrl(server).searchParams.get("event_before")).toBe("7d");
  });

  it.each(["createdAfter", "createdBefore", "observedAfter", "observedBefore", "eventAfter", "eventBefore"])(
    "refuses an invalid Date as %s before any request",
    async (name) => {
      const { server, client } = listing();
      const options = { [name]: new Date("nope") } as ListMemoriesOptions;
      await expect(client.listMemories(options)).rejects.toThrow(`${name} must be a valid Date`);
      expect(server.requests).toHaveLength(0);
    },
  );

  it("keeps the code and the field of the server's 422", async () => {
    const { server, client } = listing();
    const body = { error: "VAL-001", message: "created_after must be an ISO 8601 date", details: { field: "created_after" } };
    server.restResponses[LIST] = { status: 422, body: JSON.stringify(body) };
    const err = await failure(client.listMemories({ createdAfter: "yesterday" }));
    expect(err).toBeInstanceOf(KaguraConnectionError);
    expect(err).toMatchObject({ code: "VAL-001", details: { field: "created_after" } });
  });
});

describe("listMemories rows (memory-cloud#3376)", () => {
  it("returns a v0.231.0 row as sent, its new fields typed", async () => {
    const event = { ...ROW, event_start: "2026-02-27", event_end: "2026-03-02", delivery_mode: "always", tags: [] };
    const { client } = listing(ROW, event);
    const { memories } = await client.listMemories();
    expect(memories).toEqual([ROW, event]);
    const [first, second] = memories as [MemoryListItem, MemoryListItem];
    const tags: string[] | undefined = first.tags;
    const context: string | null | undefined = first.context_id;
    const delivery: string | undefined = first.delivery_mode;
    const count: number | undefined = first.measurement_count;
    const days: Array<string | null | undefined> = [second.event_start, second.event_end];
    expect([tags, context, delivery, count]).toEqual([["health", "morning"], CTX, "on_recall", 2]);
    expect(days).toEqual(["2026-02-27", "2026-03-02"]);
  });

  it("adds nothing to a row without measurements, nor to an older server's row", async () => {
    const { measurement_count: _count, ...none } = ROW;
    const { client } = listing(none, OLD_ROW);
    const { memories } = await client.listMemories();
    expect(memories![0]).not.toHaveProperty("measurement_count");
    expect(memories![1]).toEqual(OLD_ROW);
    // How a caller tells an older server, which ignores the bounds.
    expect(memories![1]!.tags).toBeUndefined();
  });
});

describe("measurement_count on MCP rows (memory-cloud#3372)", () => {
  const counted = { memory_id: MEM, summary: "Morning run", type: "note", measurement_count: 2 };
  const plain = { memory_id: OBS, summary: "Rest day", type: "note" };

  it("is on recall's results and user_facts as sent", async () => {
    const reply = { status: "success", confidence: { level: "high" }, results: [counted, plain], count: 2, user_facts: [counted] };
    const { client } = wired("recall", reply);
    const got = await client.recall({ contextId: CTX, query: "run" });
    const count: number | undefined = got.results[0]!.measurement_count;
    const lane: number | undefined = got.user_facts![0]!.measurement_count;
    expect([count, lane]).toEqual([2, 2]);
    expect(got.results[1]).not.toHaveProperty("measurement_count");
  });

  it("is on reference's memory as sent", async () => {
    const got = await wired("reference", { status: "success", memory: counted }).client.reference({ contextId: CTX, memoryId: MEM });
    const count: number | undefined = got.memory.measurement_count;
    expect(count).toBe(2);
    const none = await wired("reference", { status: "success", memory: plain }).client.reference({ contextId: CTX, memoryId: OBS });
    expect(none.memory).not.toHaveProperty("measurement_count");
  });

  it("is on listMatching's rows as sent", async () => {
    const reply = { status: "success", memories: [counted, plain], count: 2, total: 2, has_more: false };
    const { client } = wired("list", reply);
    const got = await client.listMatching({ contextId: CTX });
    const count: number | undefined = got.memories[0]!.measurement_count;
    expect(count).toBe(2);
    expect(got.memories[1]).not.toHaveProperty("measurement_count");
  });

  it.each([
    [["recall", "run"], "recall", { status: "success", results: [counted], count: 1 }],
    [["reference", "-c", CTX, "-m", MEM], "reference", { status: "success", memory: counted }],
    [["list"], "list", { status: "success", memories: [counted], count: 1, total: 1, has_more: false }],
  ])("%j prints it", async (argv, tool, reply) => {
    const { server } = wired(tool, reply);
    const { code, out } = await cli(server, argv);
    expect(code).toBe(0);
    expect(out).toContain('"measurement_count": 2');
  });
});

describe("remember's replayed on a first write (memory-cloud#3351)", () => {
  const reply = { status: "success", memory_id: MEM, scope: "persistent", measurement_ids: [OBS], replayed: false };

  it("is returned as sent", async () => {
    const { client } = wired("remember", reply);
    const got = await client.remember({
      contextId: CTX,
      summary: "Morning run",
      content: "Easy pace.",
      observations: [{ metric: "distance", value: 5.2, unit: "km" }],
      idempotencyKey: "run-1",
    });
    expect(got).toEqual(reply);
    expect(got.replayed).toBe(false);
  });

  it("is printed by the command line", async () => {
    const { server } = wired("remember", reply);
    const argv = ["remember", "-s", "Run", "--content", "c", "--observations", '[{"metric": "m", "value": 1}]'];
    const { code, out } = await cli(server, [...argv, "--idempotency-key", "run-1"]);
    expect(code).toBe(0);
    expect(JSON.parse(out)).toEqual(reply);
  });
});

describe("the strict tool view (memory-cloud#3363)", () => {
  const mcpUrl = "https://x.test/mcp?tools=recall,reference&strict=1";

  it("refuses an unlisted tool with KaguraPermissionError, the server's code and help kept", async () => {
    const { server, client } = wired("list_workspaces", STRICT, { mcpUrl });
    const err = await failure(client.listWorkspaces());
    expect(err).toBeInstanceOf(KaguraPermissionError);
    expect(err).toMatchObject({ code: "permission_denied", requiredRole: null, help: STRICT.help });
    expect((err as KaguraPermissionError).details).toMatchObject({ error_code: "MCP-STRICT-001" });
    expect((err as KaguraPermissionError).details).not.toHaveProperty("url_error");
    // The caller's URL goes out as written.
    expect(lastUrl(server).searchParams.get("strict")).toBe("1");
  });

  it("keeps the url_error of a URL the server cannot serve", async () => {
    const url_error = "Invalid params: unknown value 'yes' for the 'strict' query parameter. Valid values: 1, 0.";
    const { client } = wired("recall", { ...STRICT, url_error });
    const err = await failure(client.recall({ contextId: CTX, query: "x" }));
    expect(err).toBeInstanceOf(KaguraPermissionError);
    expect((err as KaguraPermissionError).details).toMatchObject({ error_code: "MCP-STRICT-001", url_error });
  });

  it("is what describeTools and guide throw on a strict google view, not unknown_tool", async () => {
    const google = {
      ...STRICT,
      message: "This tool is not available on this connection.",
      help: "Only the tools this connection advertises can be called.",
    };
    for (const [tool, call] of [
      ["describe_tools", (c: ReturnType<typeof makeClient>) => c.describeTools()],
      ["guide", (c: ReturnType<typeof makeClient>) => c.guide()],
    ] as const) {
      const err = await failure(call(wired(tool, google).client));
      expect(err).toBeInstanceOf(KaguraPermissionError);
      expect((err as KaguraError).details).toMatchObject({ error_code: "MCP-STRICT-001" });
    }
  });

  it("survives the query options that are set on the URL", () => {
    const url = new URL(mcpUrlWithQuery("https://x.test/mcp?strict=1", { profile: "write", addTools: ["explore"] }));
    expect(Object.fromEntries(url.searchParams)).toEqual({ strict: "1", profile: "write", add_tools: "explore" });
  });

  const url = { note: "This MCP URL sets strict=1: only the tools in its list can be called or described here." };

  it("describeTools reads the empty listing of a strict URL", async () => {
    const reply = { status: "success", tools: [], count: 0, listed: ["describe_tools", "recall"], hint: "h", strict: true, url };
    const got = await wired("describe_tools", reply).client.describeTools();
    expect(got).toEqual(reply);
    expect(got.strict).toBe(true);
  });

  it("describeTools names an unlisted tool under unknown there", async () => {
    const definitions = [{ name: "recall", inputSchema: { type: "object" } }];
    const reply = { status: "success", definitions, strict: true, url, unknown: ["explore"], hint: "h" };
    const { server, client } = wired("describe_tools", reply);
    const got = await client.describeTools({ names: ["recall", "explore"] });
    expect(server.toolCallArgs()).toEqual({ names: ["recall", "explore"] });
    expect(got.definitions).toEqual(definitions);
    expect(got.unknown).toEqual(["explore"]);
    expect(got.strict).toBe(true);
  });
});

describe("updateContext on a feed-managed context (memory-cloud#3367)", () => {
  it.each(["feed", "stopping"])("throws a plain KaguraError with the management_mode %s", async (management_mode) => {
    const message =
      "This data is feed-managed. Finish switching to manual operation before editing or deleting it.";
    const { client } = wired("update_context", { status: "error", error: "conflict", message, management_mode });
    const err = await failure(client.updateContext({ contextId: CTX, displayName: "New name" }));
    expect((err as KaguraError).constructor).toBe(KaguraError);
    expect(err).toMatchObject({ code: "conflict", details: { management_mode } });
    expect((err as Error).message).toContain("feed-managed");
  });
});

describe("the help texts", () => {
  it.each(["claude", "codex", "hermes", "openclaw"])("setup %s names strict=1 and the counts of v0.231.0", async (harness) => {
    const { code, out } = await cli(new FakeServer(), ["setup", harness, "--help"]);
    expect(code).toBe(0);
    const flat = out.replace(/\s+/g, " ");
    expect(flat).toContain("(22 tools on 0.231.0)");
    expect(flat).toContain("a URL with strict=1 (server v0.229.0+) refuses every unlisted tool (permission_denied)");
  });

  it("the proxy names strict=1", async () => {
    const out: string[] = [];
    const deps = { output: (line: string) => void out.push(line), error: () => {} } as unknown as Parameters<typeof runProxy>[1];
    expect(await runProxy(["--help"], deps)).toBe(0);
    const flat = out.join("").replace(/\s+/g, " ");
    expect(flat).toContain("a URL with strict=1 (server v0.229.0+) refuses every unlisted tool (permission_denied)");
  });
});
