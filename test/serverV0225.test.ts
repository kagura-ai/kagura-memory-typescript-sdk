/**
 * memory-cloud v0.225.0: the measurement lists, numbers stored with a
 * memory, and the creation source of a memory.
 *
 * - `list_measurement_metrics` / `list_measurements` (memory-cloud#3344).
 * - `remember`'s `observations` + `idempotency_key`, the tag filter on both
 *   lists and `memory_id` on an observation row (memory-cloud#3345).
 * - `source_ref` on memory reads and as a filter (memory-cloud#3346).
 *
 * Every reply below is shaped as the server at tag `v0.225.0` sends it.
 */

import { describe, expect, it } from "vitest";

import { runCli, type CliDeps } from "../src/cli/run.js";
import {
  KaguraError,
  KaguraNotFoundError,
  KaguraResponseError,
  type ListMeasurementMetricsOptions,
  type ListMeasurementsOptions,
  type MeasurementList,
  type MeasurementMemoryFilters,
  type MeasurementMetricList,
  type MeasurementUnitMode,
  type RememberObservation,
  type RememberOptions,
} from "../src/index.js";
import { FakeServer, makeClient } from "./fakeServer.js";

const CTX = "c0ffee00-0000-4000-8000-000000000001";
const MEM = "c0ffee00-0000-4000-8000-00000000000a";
const OBS = "c0ffee00-0000-4000-8000-0000000000b1";
const OBS2 = "c0ffee00-0000-4000-8000-0000000000b2";
const SOURCE = "msrc_0123456789ABCDEFGHijkl";

const METRICS = {
  status: "success",
  metrics: [
    { metric: "weight", unit: null, count: 1, latest_value: 70, latest_measured_at: "2026-01-01T00:00:00Z" },
    { metric: "weight", unit: "kg", count: 42, latest_value: 71.5, latest_measured_at: "2026-03-10T08:00:00Z" },
  ],
  count: 2,
  has_more: true,
  next_cursor: "b3BhcXVl",
};
const ROW = { id: OBS, metric: "weight", value: 71.5, unit: "kg", measured_at: "2026-03-10T08:00:00Z", memory_id: MEM };
const MEASUREMENTS = { status: "success", measurements: [ROW], count: 1, has_more: false, next_cursor: null };

function wired(tool: string, reply: unknown) {
  const server = new FakeServer();
  server.toolResults[tool] = reply;
  return { server, client: makeClient(server) };
}

async function failure(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error("expected a rejection");
}

/** `IdempotencyKeyReusedError` on MCP: its reason as the code, no other field. */
const REUSED = {
  status: "error",
  error: "idempotency_key_reused",
  message:
    "idempotency_key was already used with a different request. Nothing was written; send a new key for a new memory.",
};

const toolCalls = (server: FakeServer) => server.requests.filter((r) => r.body?.method === "tools/call");
const refusal = (error: string, message: string) => ({ status: "error", error, message });

async function cli(server: FakeServer, argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const deps = {
    write: (line: string) => void out.push(line),
    writeError: (line: string) => void err.push(line),
    // A configured context `measure` must not fall back to.
    loadConfig: () => ({ api_key: "k", context_id: "ctx-from-config" }),
    makeClient: (o: Record<string, unknown>) => makeClient(server, o),
  } as unknown as CliDeps;
  const code = await runCli(argv, deps);
  return { code, err: err.join("\n"), out: out.join("\n") };
}

describe("listMeasurementMetrics (memory-cloud#3344)", () => {
  it("sends only context_id when nothing else is given, and returns the page", async () => {
    const { server, client } = wired("list_measurement_metrics", METRICS);
    const page: MeasurementMetricList = await client.listMeasurementMetrics({ contextId: CTX });
    expect((toolCalls(server)[0]!.body!.params as { name: string }).name).toBe("list_measurement_metrics");
    expect(server.toolCallArgs()).toEqual({ context_id: CTX });
    expect(page).toEqual(METRICS);
  });

  it("sends the memory filters, the cursor and the limit by their wire names", async () => {
    const { server, client } = wired("list_measurement_metrics", METRICS);
    const options: ListMeasurementMetricsOptions = {
      contextId: CTX,
      tags: ["a", "b"],
      tagsMatch: "all",
      sourceRef: SOURCE,
      cursor: "b3BhcXVl",
      limit: 10,
    };
    await client.listMeasurementMetrics(options);
    expect(server.toolCallArgs()).toEqual({
      context_id: CTX,
      tags: ["a", "b"],
      tags_match: "all",
      source_ref: SOURCE,
      cursor: "b3BhcXVl",
      limit: 10,
    });
  });

  it("drops fields it does not name and fills status, unit and next_cursor", async () => {
    const row = { metric: "reps", count: 3, latest_value: 12, latest_measured_at: "2026-01-01T00:00:00Z", extra: 1 };
    const { client } = wired("list_measurement_metrics", { metrics: [row], count: 1, has_more: false, extra: 1 });
    expect(await client.listMeasurementMetrics({ contextId: CTX })).toEqual({
      status: "success",
      metrics: [{ metric: "reps", unit: null, count: 3, latest_value: 12, latest_measured_at: "2026-01-01T00:00:00Z" }],
      count: 1,
      has_more: false,
      next_cursor: null,
    });
  });
});

describe("listMeasurements (memory-cloud#3344)", () => {
  it("sends every filter, a string time as given and a Date as its instant", async () => {
    const { server, client } = wired("list_measurements", MEASUREMENTS);
    const unitMode: MeasurementUnitMode = "exact";
    const filters: MeasurementMemoryFilters = { tags: ["a"], tagsMatch: "any", sourceRef: "unknown" };
    const options: ListMeasurementsOptions = {
      contextId: CTX,
      metric: "weight",
      unitMode,
      unit: "kg",
      start: "2026-01-01",
      end: new Date(Date.UTC(2026, 3, 1)),
      ...filters,
      cursor: "x",
      limit: 100,
    };
    const page: MeasurementList = await client.listMeasurements(options);
    expect(server.toolCallArgs()).toEqual({
      context_id: CTX,
      metric: "weight",
      unit_mode: "exact",
      unit: "kg",
      start: "2026-01-01",
      end: "2026-04-01T00:00:00.000Z",
      tags: ["a"],
      tags_match: "any",
      source_ref: "unknown",
      cursor: "x",
      limit: 100,
    });
    expect(page).toEqual(MEASUREMENTS);
  });

  it("sends only context_id without filters; null is not set", async () => {
    const { server, client } = wired("list_measurements", MEASUREMENTS);
    const nulls = { contextId: CTX, metric: null, unit: null, unitMode: null, start: null, tags: null, sourceRef: null };
    await client.listMeasurements(nulls as unknown as ListMeasurementsOptions);
    expect(server.toolCallArgs()).toEqual({ context_id: CTX });
  });

  it("leaves the unit selection, an empty tag list and the limit to the server", async () => {
    const { server, client } = wired("list_measurements", MEASUREMENTS);
    await client.listMeasurements({ contextId: CTX, unitMode: "unitless", unit: "kg", tags: [], limit: 1000 });
    expect(server.toolCallArgs()).toEqual({
      context_id: CTX,
      unit_mode: "unitless",
      unit: "kg",
      tags: [],
      limit: 1000,
    });
  });

  it("reads memory_id null when the row has none", async () => {
    const { memory_id: _memoryId, ...standalone } = ROW;
    const reply = { ...MEASUREMENTS, measurements: [standalone, { ...ROW, unit: null, memory_id: null }], count: 2 };
    const page = await wired("list_measurements", reply).client.listMeasurements({ contextId: CTX });
    expect(page.measurements).toEqual([
      { ...ROW, memory_id: null },
      { ...ROW, unit: null, memory_id: null },
    ]);
  });

  it("pages with next_cursor until it is null", async () => {
    const server = new FakeServer();
    server.toolTextQueues.list_measurements = [
      JSON.stringify({ ...MEASUREMENTS, has_more: true, next_cursor: "p2" }),
      JSON.stringify({ ...MEASUREMENTS, measurements: [{ ...ROW, id: OBS2 }] }),
    ];
    const client = makeClient(server);
    const ids: string[] = [];
    let cursor: string | null = null;
    do {
      const page: MeasurementList = await client.listMeasurements({
        contextId: CTX,
        metric: "weight",
        ...(cursor !== null ? { cursor } : {}),
      });
      ids.push(...page.measurements.map((row) => row.id));
      cursor = page.next_cursor;
    } while (cursor !== null);
    expect(ids).toEqual([OBS, OBS2]);
    expect(server.toolCallArgs(1)).toEqual({ context_id: CTX, metric: "weight", cursor: "p2" });
  });

  it.each([
    [{ metric: "" }, "metric must be a non-empty string, got ''"],
    [{ metric: "m".repeat(65) }, "metric must be at most 64 characters, got 65"],
    [{ unit: "" }, "unit must be a non-empty string of at most 32 characters, got ''"],
    [{ start: new Date("nope") }, "start must be a valid Date"],
    [{ end: new Date("nope") }, "end must be a valid Date"],
    [{ tags: "abc" }, "tags must be a list of strings, not str"],
  ])("refuses %j before any request", async (bad, message) => {
    const { server, client } = wired("list_measurements", MEASUREMENTS);
    const options = { contextId: CTX, ...bad } as unknown as ListMeasurementsOptions;
    await expect(client.listMeasurements(options)).rejects.toThrow(message);
    expect(toolCalls(server)).toHaveLength(0);
  });
});

describe("both lists: refusals and drift", () => {
  const lists = [
    ["list_measurement_metrics", "MeasurementMetricList", METRICS, "metrics"],
    ["list_measurements", "MeasurementList", MEASUREMENTS, "measurements"],
  ] as const;
  const call = (tool: string, reply: unknown) => {
    const { client } = wired(tool, reply);
    return tool === "list_measurements"
      ? client.listMeasurements({ contextId: CTX })
      : client.listMeasurementMetrics({ contextId: CTX });
  };

  it.each(lists)("%s keeps the server's refusal", async (tool) => {
    const cursor = await failure(call(tool, refusal("validation_error", "cursor must be the next_cursor")));
    expect(cursor).toBeInstanceOf(KaguraError);
    expect((cursor as KaguraError).code).toBe("validation_error");
    expect(await failure(call(tool, refusal("context_not_found", "x")))).toBeInstanceOf(KaguraNotFoundError);
  });

  it.each(lists)("%s on an older server says unknown_tool", async (tool) => {
    await expect(call(tool, refusal("unknown_tool", `Unknown tool: ${tool}`))).rejects.toThrow(
      `${tool} failed (unknown_tool): Unknown tool: ${tool}`,
    );
  });

  it.each(lists)("%s: a reply without its rows or has_more is no complete list", async (tool, model, reply, key) => {
    const { [key]: _rows, has_more: _more, ...rest } = reply as Record<string, unknown>;
    const err = (await failure(call(tool, rest))) as KaguraResponseError;
    expect(err).toBeInstanceOf(KaguraResponseError);
    expect(err.operation).toBe(tool);
    expect(err.message).toContain(`for ${model} (${key}: Field required; has_more: Field required)`);
  });

  it.each(lists)("%s names an unreadable row field", async (tool, _model, reply, key) => {
    const err = await failure(call(tool, { ...reply, [key]: [{}] }));
    expect((err as Error).message).toContain(`${key}.0.metric: Field required`);
  });
});

describe("remember with observations (memory-cloud#3345)", () => {
  const STORED = { status: "success", memory_id: MEM, scope: "working", version: 1, measurement_ids: [OBS, OBS2] };
  const BASE: RememberOptions = { contextId: CTX, summary: "Morning run", content: "Easy pace." };

  it("sends the observations by their wire names and returns the ids", async () => {
    const { server, client } = wired("remember", STORED);
    const observations: RememberObservation[] = [
      { metric: "distance", value: 5.2, unit: "km" },
      { metric: "duration", value: 31, measuredAt: new Date(Date.UTC(2026, 11, 27, 7)) },
      { metric: "reps", value: 3, measuredAt: "2026-12-27T07:00:00" },
    ];
    const reply = await client.remember({ ...BASE, observations, idempotencyKey: "run-1" });
    expect(server.toolCallArgs()).toMatchObject({
      observations: [
        { metric: "distance", value: 5.2, unit: "km" },
        { metric: "duration", value: 31, measured_at: "2026-12-27T07:00:00.000Z" },
        { metric: "reps", value: 3, measured_at: "2026-12-27T07:00:00" },
      ],
      idempotency_key: "run-1",
    });
    const ids: string[] | undefined = reply.measurement_ids;
    expect(ids).toEqual([OBS, OBS2]);
    expect(reply.replayed).toBeUndefined();
    expect(observations[1]).toHaveProperty("measuredAt"); // the caller's own is not changed
  });

  it("returns a replay as sent", async () => {
    const { client } = wired("remember", { ...STORED, replayed: true });
    const reply = await client.remember({ ...BASE, observations: [{ metric: "m", value: 1 }], idempotencyKey: "k" });
    expect(reply.replayed).toBe(true);
  });

  it("sends neither argument unless set", async () => {
    const { server, client } = wired("remember", STORED);
    await client.remember(BASE);
    const args = server.toolCallArgs();
    expect(args).not.toHaveProperty("observations");
    expect(args).not.toHaveProperty("idempotency_key");
  });

  it("leaves the pairing, the count and an unknown key to the server", async () => {
    const { server, client } = wired("remember", STORED);
    await client.remember({ ...BASE, observations: [] });
    await client.remember({ ...BASE, idempotencyKey: "" });
    const wire = { metric: "m", value: 1, unit: null, measured_at: "2026-01-01", note: "x" };
    await client.remember({ ...BASE, observations: [wire as unknown as RememberObservation] });
    expect(server.toolCallArgs(0).observations).toEqual([]);
    expect(server.toolCallArgs(1).idempotency_key).toBe("");
    // Not dropped: the observation would silently be stored as of now.
    expect(server.toolCallArgs(2).observations).toEqual([
      { metric: "m", value: 1, measured_at: "2026-01-01", note: "x" },
    ]);
  });

  it.each([
    ["x", "observations must be a list of dicts, got str"],
    [[5], "observations[0] must be a dict, got int"],
    [[{ metric: "m", value: 1 }, { value: 1 }], "observations[1]: metric must be a non-empty string, got None"],
    [[{ metric: "m", value: "1" }], "observations[0]: value must be a number, got str"],
    [[{ metric: "m", value: Number.NaN }], "observations[0]: value must be finite (NaN and infinity are rejected)"],
    [[{ metric: "m", value: 1, unit: "" }], "observations[0]: unit must be a non-empty string of at most 32"],
    [[{ metric: "m", value: 1, measuredAt: new Date("nope") }], "observations[0]: measuredAt must be a valid Date"],
  ])("refuses %j before any request", async (observations, message) => {
    const { server, client } = wired("remember", STORED);
    const options = { ...BASE, observations, idempotencyKey: "k" } as unknown as RememberOptions;
    const err = await failure(client.remember(options));
    expect((err as Error).message).toContain(message);
    expect(toolCalls(server)).toHaveLength(0);
  });

  it("keeps the order of several observations of one metric, none given a time", async () => {
    const { server, client } = wired("remember", STORED);
    const observations = [3, 1, 2].map((value) => ({ metric: "reps", value }));
    await client.remember({ ...BASE, observations, idempotencyKey: "k" });
    expect(server.toolCallArgs().observations).toEqual(observations);
  });

  it("throws a plain KaguraError with the code of a key used for another request, and sends it once", async () => {
    const { server, client } = wired("remember", REUSED);
    const err = await failure(
      client.remember({ ...BASE, observations: [{ metric: "m", value: 1 }], idempotencyKey: "k" }),
    );
    expect((err as KaguraError).constructor).toBe(KaguraError);
    expect(err).toMatchObject({ code: "idempotency_key_reused", details: {}, outcome: null });
    expect((err as Error).message).toContain("Nothing was written; send a new key for a new memory.");
    expect(toolCalls(server)).toHaveLength(1);
  });

  it("rememberBatch returns the row of an item that carries either field", async () => {
    const row = { index: 0, status: "error", error: "invalid_argument", message: "item does not accept 'observations' (single remember only)." };
    const reply = { status: "success", results: [row], count: 1, succeeded: 0, candidates: 0, failed: 1 };
    const { server, client } = wired("remember_batch", reply);
    const item = { summary: "Morning run", content: "Easy pace.", type: "note", observations: [{ metric: "m", value: 1 }] };
    const batch = await client.rememberBatch({ contextId: CTX, items: [item] });
    expect(batch.results[0]).toMatchObject({ error: "invalid_argument" });
    expect((server.toolCallArgs().items as unknown[])[0]).toEqual(item);
  });
});

describe("mergeContexts (memory-cloud#3345)", () => {
  it("returns merged_observations as sent", async () => {
    const reply = {
      status: "success",
      message: "Merged 3 memories from source to target.",
      merged: 3,
      merged_observations: 7,
      source_id: CTX,
      target_id: MEM,
      delete_source: false,
    };
    const { client } = wired("merge_contexts", reply);
    expect(await client.mergeContexts({ sourceId: CTX, targetId: MEM })).toEqual(reply);
  });
});

describe("source_ref (memory-cloud#3346)", () => {
  it.each([SOURCE, "unknown"])("is returned as sent (%s) by reference, listMatching and listMemories", async (ref) => {
    const memory = { status: "success", memory: { memory_id: MEM, source_ref: ref } };
    const got = await wired("reference", memory).client.reference({ contextId: CTX, memoryId: MEM });
    const typed: string | undefined = got.memory.source_ref;
    expect(typed).toBe(ref);

    const listed = { status: "success", memories: [{ memory_id: MEM, source_ref: ref }], total: 1, has_more: false };
    const { server, client } = wired("list", listed);
    const list = await client.listMatching({ contextId: CTX, filters: { source_ref: ref } });
    const row: string | undefined = list.memories[0]!.source_ref;
    expect(row).toBe(ref);
    expect(server.toolCallArgs().filters).toEqual({ source_ref: ref });

    server.restResults["/api/v1/memory/list"] = { memories: [{ id: MEM, source_ref: ref }], total: 1, has_more: false };
    const rest = await client.listMemories({ contextId: CTX, sourceRef: ref });
    const item: string | undefined = rest.memories![0]!.source_ref;
    expect(item).toBe(ref);
    expect(new URL(server.requests.at(-1)!.url).searchParams.get("source_ref")).toBe(ref);
  });

  it.each([
    ["recall", "source_ref is a filter of list; recall does not filter by source"],
    ["list", "source_ref must be the source_ref of a memory, or 'unknown'"],
  ])("%s keeps the server's refusal of the filter", async (tool, message) => {
    const { server, client } = wired(tool, refusal("validation_error", message));
    const filters = { source_ref: tool === "recall" ? SOURCE : [SOURCE] };
    const call =
      tool === "recall"
        ? client.recall({ contextId: CTX, query: "run", filters })
        : client.listMatching({ contextId: CTX, filters });
    const err = await failure(call);
    expect(err).toBeInstanceOf(KaguraError);
    expect((err as KaguraError).code).toBe("validation_error");
    expect((err as Error).message).toContain(message);
    expect(server.toolCallArgs().filters).toEqual(filters); // sent, not dropped
  });

  it("is not a listMemories parameter unless set", async () => {
    const server = new FakeServer();
    server.restResults["/api/v1/memory/list"] = { memories: [], total: 0, has_more: false };
    await makeClient(server).listMemories({ contextId: CTX });
    expect(new URL(server.requests.at(-1)!.url).searchParams.has("source_ref")).toBe(false);
  });
});

describe("the command line", () => {
  it("measure metrics prints the page, for the context named", async () => {
    const { server } = wired("list_measurement_metrics", METRICS);
    const argv = ["measure", "metrics", CTX, "--tags", "a, b", "--tags-match", "all", "--source-ref", SOURCE];
    const { code, out } = await cli(server, [...argv, "--limit", "10", "--cursor", "c"]);
    expect(code).toBe(0);
    expect(server.toolCallArgs()).toEqual({
      context_id: CTX,
      tags: ["a", "b"],
      tags_match: "all",
      source_ref: SOURCE,
      cursor: "c",
      limit: 10,
    });
    expect(JSON.parse(out)).toEqual(METRICS);
  });

  it("measure list passes every filter on", async () => {
    const { server } = wired("list_measurements", MEASUREMENTS);
    const argv = ["measure", "list", CTX, "--metric", "weight", "--unit-mode", "exact", "--unit", "kg"];
    const more = ["--start", "2026-01-01", "--end", "2026-02-01", "--source-ref", "unknown", "--tags", "a"];
    const { code, out } = await cli(server, [...argv, ...more]);
    expect(code).toBe(0);
    expect(server.toolCallArgs()).toEqual({
      context_id: CTX,
      metric: "weight",
      unit_mode: "exact",
      unit: "kg",
      start: "2026-01-01",
      end: "2026-02-01",
      source_ref: "unknown",
      tags: ["a"],
    });
    expect(JSON.parse(out)).toEqual(MEASUREMENTS);
  });

  it.each([
    ["metrics", "list_measurement_metrics", METRICS],
    ["list", "list_measurements", MEASUREMENTS],
  ])("measure %s takes a blank --cursor as the first page", async (command, tool, reply) => {
    for (const blank of ["", " "]) {
      const { server } = wired(tool, reply);
      const { code } = await cli(server, ["measure", command, CTX, "--cursor", blank]);
      expect(code).toBe(0);
      expect(server.toolCallArgs()).toEqual({ context_id: CTX });
    }
  });

  it.each([
    [["measure", "list"], "Missing argument 'CONTEXT_ID'."],
    [["measure", "metrics"], "Missing argument 'CONTEXT_ID'."],
    [["measure", "list", CTX, "extra"], "Got unexpected extra argument (extra)"],
    [["measure", "list", CTX, "--unit-mode", "none"], "'none' is not one of 'all', 'unitless', 'exact'."],
    [["measure", "metrics", CTX, "--tags-match", "some"], "'some' is not one of 'any', 'all'."],
    [["measure", "metrics", CTX, "--limit", "101"], "101 is not in the range 1<=x<=100."],
    [
      ["list", "--source-ref", SOURCE, "--filters", '{"source_ref": "unknown"}'],
      "--source-ref and source_ref in --filters are the same filter; give one of them.",
    ],
    [["remember", "-s", "s", "--content", "c", "--observations", "{}"], "--observations must be a JSON array of objects, got dict."],
    ...[["[1]", "int at index 0"], ['[{"metric": "m", "value": 1}, null]', "NoneType at index 1"], ["[[]]", "list at index 0"]].map(
      ([json, got]): [string[], string] => [
        ["remember", "-s", "s", "--content", "c", "--observations", json!, "--idempotency-key", "k"],
        `--observations must be a JSON array of objects, got ${got}. Example: --observations `,
      ],
    ),
    // An unset shell variable must not list every source.
    ...[["list", "-c", CTX], ["measure", "metrics", CTX], ["measure", "list", CTX]].flatMap((command) =>
      ["", " "].map((blank): [string[], string] => [
        [...command, "--source-ref", blank],
        "Invalid value for '--source-ref': must not be blank; give a memory's source_ref, or 'unknown'.",
      ]),
    ),
    ...["metrics", "list"].flatMap((command) =>
      ["", " ", ",", " , "].map((blank): [string[], string] => [
        ["measure", command, CTX, "--tags", blank],
        "Invalid value for '--tags': must not be blank; give at least one tag.",
      ]),
    ),
    // Each beside a good value of the other option, so only the blank one is at fault.
    ...["", " ", "\t\n"].flatMap((blank): [string[], string][] => [
      [
        ["remember", "-s", "s", "--content", "c", "--observations", blank, "--idempotency-key", "k"],
        "Invalid value for '--observations': must not be blank; give a JSON array of objects.",
      ],
      [
        ["remember", "-s", "s", "--content", "c", "--observations", '[{"metric": "m", "value": 1}]', "--idempotency-key", blank],
        "Invalid value for '--idempotency-key': must not be blank; give your own key for this write.",
      ],
    ]),
    [["remember", "-s", "s", "--content", "c", "--observations", "[1"], "Invalid JSON for --observations: "],
  ])("%j is a usage error", async (argv, message) => {
    const server = new FakeServer();
    const { code, err } = await cli(server, argv);
    expect(code).toBe(2);
    expect(err).toContain(message);
    expect(server.requests).toHaveLength(0);
  });

  it.each([
    [["--source-ref", SOURCE], { source_ref: SOURCE }],
    [["--source-ref", "unknown", "--filters", '{"type": "note"}'], { type: "note", source_ref: "unknown" }],
  ])("list %j is the source_ref filter", async (options, filters) => {
    const memory = { memory_id: MEM, summary: "Run", source_ref: SOURCE };
    const { server } = wired("list", { status: "success", memories: [memory], count: 1, total: 1, has_more: false });
    const { code, out } = await cli(server, ["list", "-c", CTX, ...options]);
    expect(code).toBe(0);
    expect(server.toolCallArgs()).toEqual({ context_id: CTX, filters });
    expect(JSON.parse(out).memories).toEqual([memory]);
  });

  it("remember exits 1 with the server's message when the key stored another request", async () => {
    const { server } = wired("remember", REUSED);
    const argv = ["remember", "-s", "Run", "--content", "c", "--observations", '[{"metric": "m", "value": 1}]'];
    const { code, err } = await cli(server, [...argv, "--idempotency-key", "k"]);
    expect(code).toBe(1);
    expect(err).toContain("idempotency_key was already used with a different request.");
  });

  it("remember stores observations and prints the ids", async () => {
    const reply = { status: "success", memory_id: MEM, measurement_ids: [OBS] };
    const { server } = wired("remember", reply);
    const item = { metric: "distance", value: 5.2, unit: "km", measured_at: "2026-12-27T07:00:00Z" };
    const argv = ["remember", "-s", "Run", "--content", "c", "--observations", JSON.stringify([item])];
    const { code, out } = await cli(server, [...argv, "--idempotency-key", "run-1"]);
    expect(code).toBe(0);
    expect(server.toolCallArgs()).toMatchObject({ observations: [item], idempotency_key: "run-1" });
    expect(JSON.parse(out)).toEqual(reply);
  });

  it("remember refuses a NaN before any request, and sends neither option when left out", async () => {
    const { server } = wired("remember", { status: "success" });
    const base = ["remember", "-s", "Run", "--content", "c"];
    const bad = await cli(server, [...base, "--observations", '[{"metric": "m", "value": NaN}]']);
    expect([bad.code, toolCalls(server).length]).toEqual([1, 0]);
    expect(bad.err).toContain("observations[0]: value must be finite");
    const plain = await cli(server, base);
    expect(plain.code).toBe(0);
    expect(server.toolCallArgs()).not.toHaveProperty("observations");
    expect(server.toolCallArgs()).not.toHaveProperty("idempotency_key");
  });
});
