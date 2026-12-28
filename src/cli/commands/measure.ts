/**
 * `kagura-memory measure record`, `measure series`, `measure metrics` and
 * `measure list` — the measurement lane (the HOW-MUCH axis, server
 * v0.54.0+; the two lists v0.225.0+).
 *
 * All take the context id as a **positional**, with no `.kagura.json`
 * fallback, as `edge` and `sleep` do: an observation recorded in the
 * wrong context cannot be deleted, so the context is always named.
 */

import { examples, requireArg, rejectExtraArgs, type Command, type CommandGroup } from "../command.js";
import {
  CliUsageError,
  blankToUndefined,
  optionalChoice,
  optionalRanged,
  parseChoice,
  parseFloatOption,
  parseSourceRef,
  parseTagsFilter,
} from "../parse.js";
import type { FlagSpec, ParsedArgs } from "../parseArgs.js";
import { runClientCommand } from "../runClientCommand.js";
import type { MeasurementAggregate, MeasurementPeriod, MeasurementUnitMode } from "../../models.js";

/**
 * An unknown `--name=value` as `record`'s errors name it: `--name`, as the
 * parser names it for every other command, since the value may be a
 * credential (`--api-key=…`). Click names the whole token here. A value
 * given as its own argument cannot be told from one, in either CLI.
 */
function withoutValue(token: string): string {
  const eq = token.startsWith("--") ? token.indexOf("=") : -1;
  return eq === -1 ? token : token.slice(0, eq);
}

const UNIT: FlagSpec = { name: "unit", type: "value", help: "Display unit, e.g. 'kg' (max 32 chars)." };
const AT: FlagSpec = {
  name: "at",
  type: "value",
  help: "ISO 8601 observation time (naive = UTC). Default: now.",
};

const record: Command = {
  summary: "Append one numeric observation to METRIC's series in a context.",
  args: "CONTEXT_ID METRIC VALUE",
  description:
    "  Append-only: recording the same point twice stores two rows, and there is no\n" +
    "  delete. Measurements are never embedded, never returned by recall, and never\n" +
    "  merged or rewritten by Sleep consolidation; use `kagura-memory remember` for\n" +
    '  prose such as "hit goal weight".\n\n' +
    "  Examples:\n" +
    "    kagura-memory measure record <context-id> weight_kg 71.5 --unit kg\n" +
    "    kagura-memory measure record <context-id> pnl_usd -120 --at 2026-09-01T00:00:00Z",
  // A negative VALUE such as -3.5 is a value, not the unknown option -3,
  // and needs no `--`. The catch, as in click: every option this command
  // does not declare arrives as a positional too. After the three
  // arguments it is an extra argument, refused below, and in the VALUE
  // slot the float conversion refuses it; the CONTEXT_ID and METRIC slots
  // are checked by hand.
  ignoreUnknownOptions: true,
  spec: { flags: [UNIT, AT] },
  run: async (deps, args) => {
    // Click's order: the missing arguments, the VALUE conversion, the
    // extra arguments, then the command's own check.
    const contextId = requireArg(args, 0, "CONTEXT_ID");
    const metric = requireArg(args, 1, "METRIC");
    // No `--…` token is a float, so only the message changes.
    const value = parseFloatOption("VALUE", withoutValue(requireArg(args, 2, "VALUE")));
    rejectExtraArgs({ ...args, positionals: args.positionals.map(withoutValue) }, 3);
    // A mistyped option (`ctx --weight 71.5`, `-c dev 71.5`) lands here as
    // an argument. Sent, it would append a junk series the append-only
    // lane cannot delete, so it is refused as the option it almost
    // certainly is — after `--` too, as the Python CLI refuses it there:
    // no context id begins with `-`, and the SDK still takes such a metric
    // from a caller who means one.
    for (const token of [contextId, metric]) {
      if (token.startsWith("-")) throw new CliUsageError(`No such option: ${withoutValue(token)}`);
    }
    const { unit, at } = args.values;
    return runClientCommand(
      deps,
      undefined,
      // NaN, infinity and a bad metric or unit are the client's to refuse
      // (exit 1), with the Python SDK's messages, as the Python CLI does.
      (client) =>
        client.recordMeasurement({
          contextId,
          metric,
          value,
          ...(at !== undefined ? { measuredAt: at } : {}),
          ...(unit !== undefined ? { unit } : {}),
        }),
      { needsContext: false },
    );
  },
};

const PERIODS: readonly MeasurementPeriod[] = ["day", "week", "month"];
const AGGREGATES: readonly MeasurementAggregate[] = ["avg", "min", "max", "sum", "count", "last"];

const PERIOD: FlagSpec = {
  name: "period",
  type: "value",
  metavar: `[${PERIODS.join("|")}]`,
  help: "Bucket size (server default: day).",
};
const AGG: FlagSpec = {
  name: "agg",
  type: "value",
  metavar: `[${AGGREGATES.join("|")}]`,
  help: "Per-bucket aggregate (server default: avg; 'last' = most recent value).",
};
const START: FlagSpec = {
  name: "start",
  type: "value",
  help: "ISO 8601 window start, inclusive (naive = UTC). Default: end minus 30 days.",
};
const END: FlagSpec = {
  name: "end",
  type: "value",
  help: "ISO 8601 window end, exclusive (naive = UTC). Default: now. Max window: 365 days.",
};

const series: Command = {
  summary: "Read METRIC's series in a context, bucketed and aggregated.",
  args: "CONTEXT_ID METRIC",
  description:
    "  Empty buckets are omitted, and buckets align to UTC boundaries.\n\n" +
    "  Examples:\n" +
    "    kagura-memory measure series <context-id> weight_kg --period week\n" +
    "    kagura-memory measure series <context-id> pnl_usd --agg sum --start 2026-01-01T00:00:00",
  spec: { flags: [PERIOD, AGG, START, END] },
  run: async (deps, args) => {
    // Click converts the options before it looks at the arguments, so a
    // bad choice is reported ahead of a missing or extra argument. Both
    // choices match exactly (click's default), in declaration order where
    // click would take argv order.
    const { period: rawPeriod, agg: rawAgg, start, end } = args.values;
    const period = rawPeriod === undefined ? undefined : parseChoice(PERIOD, rawPeriod, PERIODS);
    const agg = rawAgg === undefined ? undefined : parseChoice(AGG, rawAgg, AGGREGATES);
    const contextId = requireArg(args, 0, "CONTEXT_ID");
    const metric = requireArg(args, 1, "METRIC");
    rejectExtraArgs(args, 2);
    return runClientCommand(
      deps,
      undefined,
      // An empty --start= / --end= is sent, for the server to refuse, as
      // the Python CLI sends it.
      (client) =>
        client.recallSeries({
          contextId,
          metric,
          ...(period !== undefined ? { period } : {}),
          ...(agg !== undefined ? { agg } : {}),
          ...(start !== undefined ? { start } : {}),
          ...(end !== undefined ? { end } : {}),
        }),
      { needsContext: false },
    );
  },
};

const TAGS_MATCHES = ["any", "all"] as const;
const TAGS: FlagSpec = {
  name: "tags",
  type: "value",
  help: "Comma-separated tags of the memory an observation was stored with (exact spelling).",
};
const TAGS_MATCH: FlagSpec = {
  name: "tags-match",
  type: "value",
  metavar: `[${TAGS_MATCHES.join("|")}]`,
  help: "With --tags: any of them (server default) or all.",
};
const SOURCE_REF: FlagSpec = {
  name: "source-ref",
  type: "value",
  help: "That memory's source_ref, or 'unknown' for memories with none recorded.",
};
const CURSOR: FlagSpec = {
  name: "cursor",
  type: "value",
  help: "next_cursor of the previous page, with the same filters",
};
const LIMIT: FlagSpec = {
  range: { min: 1, max: 100, rangeLabel: "1<=x<=100", integer: true },
  name: "limit",
  type: "value",
  metavar: "INTEGER",
  help: "Rows per page (default 50)",
};
const LIST_FLAGS: readonly FlagSpec[] = [TAGS, TAGS_MATCH, SOURCE_REF, CURSOR, LIMIT];

/** The options `measure metrics` and `measure list` share, as the client takes them. */
function listOptions(args: ParsedArgs) {
  const tagsMatch = optionalChoice(args, TAGS_MATCH, TAGS_MATCHES);
  const limit = optionalRanged(args, LIMIT);
  const tags = parseTagsFilter(args);
  // A blank cursor is the first page, as in the Python CLI.
  const cursor = blankToUndefined(args.values.cursor);
  const sourceRef = parseSourceRef(args);
  return {
    ...(tags !== undefined ? { tags } : {}),
    ...(tagsMatch !== undefined ? { tagsMatch } : {}),
    ...(sourceRef !== undefined ? { sourceRef } : {}),
    ...(cursor !== undefined ? { cursor } : {}),
    ...(limit !== undefined ? { limit } : {}),
  };
}

const metrics: Command = {
  summary: "List the metrics recorded in a context (server v0.225.0+).",
  args: "CONTEXT_ID",
  description:
    "  One row per exact (metric, unit) pair with its count and latest value; units\n" +
    "  are never merged or converted. Page on with --cursor while has_more is true.\n" +
    "  With --tags or --source-ref only observations stored with a matching memory\n" +
    "  count, so none recorded by `measure record`.\n\n" +
    examples("measure metrics <context-id>", "measure metrics <context-id> --tags training,2026 --tags-match all"),
  spec: { flags: LIST_FLAGS },
  run: async (deps, args) => {
    const options = listOptions(args);
    const contextId = requireArg(args, 0, "CONTEXT_ID");
    rejectExtraArgs(args, 1);
    return runClientCommand(
      deps,
      undefined,
      (client) => client.listMeasurementMetrics({ contextId, ...options }),
      { needsContext: false },
    );
  },
};

const UNIT_MODES: readonly MeasurementUnitMode[] = ["all", "unitless", "exact"];
const UNIT_MODE: FlagSpec = {
  name: "unit-mode",
  type: "value",
  metavar: `[${UNIT_MODES.join("|")}]`,
  help: "Default: exact with --unit, else all. unitless = recorded without a unit.",
};

const list: Command = {
  summary: "List single observations, newest first (server v0.225.0+).",
  args: "CONTEXT_ID",
  description:
    "  Without filters it pages through every retained observation you can read; there\n" +
    "  is no default window. Page on with --cursor and the same filters while has_more\n" +
    "  is true. `measure series` aggregates one metric instead.\n\n" +
    examples(
      "measure list <context-id> --metric weight --unit kg",
      "measure list <context-id> --unit-mode unitless --start 2026-01-01T00:00:00Z",
      "measure list <context-id> --source-ref unknown --limit 100",
    ),
  spec: {
    flags: [
      { name: "metric", type: "value", help: "One series only, by its exact name." },
      UNIT_MODE,
      { name: "unit", type: "value", help: "Exact unit as recorded (case-sensitive, no conversion)." },
      { name: "start", type: "value", help: "Observed at or after (ISO 8601, naive = UTC)." },
      { name: "end", type: "value", help: "Observed before (ISO 8601, naive = UTC)." },
      ...LIST_FLAGS,
    ],
  },
  run: async (deps, args) => {
    const unitMode = optionalChoice(args, UNIT_MODE, UNIT_MODES);
    const options = listOptions(args);
    const contextId = requireArg(args, 0, "CONTEXT_ID");
    rejectExtraArgs(args, 1);
    const { metric, unit, start, end } = args.values;
    return runClientCommand(
      deps,
      undefined,
      (client) =>
        client.listMeasurements({
          contextId,
          ...(metric !== undefined ? { metric } : {}),
          ...(unitMode !== undefined ? { unitMode } : {}),
          ...(unit !== undefined ? { unit } : {}),
          ...(start !== undefined ? { start } : {}),
          ...(end !== undefined ? { end } : {}),
          ...options,
        }),
      { needsContext: false },
    );
  },
};

export const MEASURE_GROUP: CommandGroup = {
  summary: "Record and read numeric measurement series (never recalled as memories).",
  commands: { list, metrics, record, series },
};
