/**
 * The direct MCP tool commands — `remember`, `recall`, `reference`,
 * `forget`, `restore`, `update-memory` and `explore`.
 *
 * Ported flag-for-flag from the Python CLI's `cli.py`. Two details are
 * easy to get wrong and are pinned by tests:
 *
 *   - `-k` has no `--k` long form, and its default differs between
 *     `recall` (5) and `forget` (10);
 *   - `remember` always sends `type` and `importance` (they have
 *     defaults) while `update-memory` sends neither unless asked, because
 *     an omitted field there means "leave unchanged".
 */

import {
  pythonOptionNames,
  sentReply,
  type KaguraClient,
  type RecallOptions,
  type RememberOptions,
  type SourceType,
  type UpdateMemoryOptions,
  validateHybridWeights,
} from "../../client.js";
import { excMessage, KaguraError } from "../../errors.js";
import type {
  DedupeMode,
  RecallOrder,
  RecallResponse,
  RecallVerbosity,
  UpdateMemoryResult,
} from "../../models.js";
import { pyStrip } from "../../pyCompat.js";
import { pyTruthy } from "../../python.js";
import { MAX_CHARS_MAX, MAX_CHARS_MIN, RECALL_FULL_MAX, RECALL_MAX_CHARS_MIN } from "../../responseBudget.js";
import { meetsMinimum } from "../../versionCheck.js";
import { examples, requireArg, requireOption, rejectExtraArgs, type Command } from "../command.js";
import { formatDumpsJson } from "../modelDump.js";
import { formatJson } from "../output.js";
import { modelDumpOf } from "../../modelDumpView.js";
import { RESTORE_MEMORY_RESULT } from "../../pyModels.js";
import {
  CliError,
  CliUsageError,
  buildDetails,
  pairedFlag,
  parseChoice,
  parseFloatOption,
  optionalRanged,
  parseIntOption,
  parseJsonArray,
  parseJsonObject,
  parseRanged,
  parseTags,
  refuseNonFinite,
} from "../parse.js";
import type { FlagSpec, ParsedArgs } from "../parseArgs.js";
import { runClientCommand } from "../runClientCommand.js";
import { forgetMismatchNote, runForgetByIds } from "./session.js";

const CONTEXT_ID: FlagSpec = {
  name: "context-id",
  short: "c",
  type: "value",
  help: "Context ID (or set in .kagura.json)",
};

const SUMMARY: FlagSpec = {
  name: "summary",
  short: "s",
  type: "value",
  help: "Memory summary (for search)",
};
const CONTENT: FlagSpec = { name: "content", type: "value", help: "Memory content (full text)" };
const TYPE: FlagSpec = { name: "type", short: "t", type: "value", help: "Memory type" };
const IMPORTANCE: FlagSpec = {
  name: "importance",
  short: "i",
  type: "value",
  metavar: "FLOAT",
  help: "Importance 0.0-1.0",
};
const TAGS: FlagSpec = {
  name: "tags",
  type: "value",
  help: "Comma-separated tags (e.g., 'python,fastapi')",
};
const MEMORY_ID: FlagSpec = { name: "memory-id", short: "m", type: "value" };

/** `-k` is short-only in Python; see FlagSpec.shortOnly. */
const kFlag = (help: string, defaultLabel?: string): FlagSpec => ({
  name: "k",
  short: "k",
  shortOnly: true,
  type: "value",
  metavar: "INTEGER",
  help,
  ...(defaultLabel !== undefined ? { defaultLabel } : {}),
});

const SOURCE_TYPES: readonly SourceType[] = ["file", "url", "vault", "api", "manual"];

const SOURCE_TYPE: FlagSpec = {
  name: "source-type",
  type: "value",
  metavar: "[file|url|vault|api|manual]",
  help: "Origin classification. Opt-in: omitted means no provenance is stamped.",
};

/**
 * `click.Choice(..., case_sensitive=False)`: matched as click matches it,
 * casefolded (`FILE`, and the `ﬁ` ligature of `ﬁle`), sending the
 * canonical lowercase value.
 */
function parseSourceType(raw: string | undefined): SourceType | undefined {
  if (raw === undefined) return undefined;
  return parseChoice(SOURCE_TYPE, raw, SOURCE_TYPES, { caseInsensitive: true });
}

/** Read a `type=float` option, or undefined when it was not passed. */
function optionalFloat(args: ParsedArgs, flag: FlagSpec): number | undefined {
  const raw = args.values[flag.name];
  return raw === undefined ? undefined : parseFloatOption(flag, raw);
}

/** Read a `type=int` option, falling back to the Python default. */
function intOr(args: ParsedArgs, flag: FlagSpec, fallback: number): number {
  const raw = args.values[flag.name];
  return raw === undefined ? fallback : parseIntOption(flag, raw);
}

/** `undefined` for an unset or blank value — Python's `_blank_to_none`. */
function blankToUndefined(value: string | undefined): string | undefined {
  return value !== undefined && pyStrip(value) ? value : undefined;
}

const OBSERVED_AT: FlagSpec = {
  name: "observed-at",
  type: "value",
  help:
    "When the fact held, not the write time: YYYY-MM-DD or an ISO 8601 datetime " +
    "(naive = UTC). Stored as details.observed_at (server v0.127.0+).",
};

const DEDUPE_MODES: readonly DedupeMode[] = ["suggest", "check", "off"];

const DEDUPE: FlagSpec = {
  name: "dedupe",
  type: "value",
  metavar: "[suggest|check|off]",
  help:
    "suggest (server default); check: write nothing when a near-duplicate exists " +
    "and print it (status duplicate_candidate, exit 0: a result, not an error); off: " +
    "never suggest a supersede for this memory, permanently (server v0.93.0+).",
};

const OBSERVATIONS_EXAMPLE = "'[{\"metric\": \"weight\", \"value\": 71.5, \"unit\": \"kg\"}]'";
const OBSERVATIONS: FlagSpec = {
  name: "observations",
  type: "value",
  help:
    "Numbers to store with the memory, as an inline JSON array of 1-50 {metric, value, unit?, " +
    "measured_at?}; needs --idempotency-key (server v0.225.0+). Read them with `measure list`.",
};

const remember: Command = {
  summary: "Store a memory directly (without AI analysis).",
  description:
    "  Coordinates in --details must be JSON numbers, not strings: the server\n" +
    "  rejects string-typed lat/lon with a 422 by design. Updating a memory\n" +
    "  replaces details wholesale; `kagura-memory update-memory --merge-details`\n" +
    "  revises location while keeping the other keys (or re-send them yourself).\n\n" +
    examples(
      'remember -s "FastAPI DI pattern" --content "Use Depends()..."',
      'remember -c dev -s "OAuth2 setup" --content "..." --tags "auth,oauth"',
      'remember -s "Spec" --content "$(cat spec.md)" \\',
      "  --source-uri file:///spec.md --source-type file",
      'remember -s "Coffee with Sato" --content "..." \\',
      '  --location "35.68,139.76,Tokyo HQ"',
      'remember -s "Release 2.0 shipped" --content "..." --observed-at 2026-11-01',
      'remember -s "Deploy key rotated" --content "..." --dedupe check',
      'remember -s "Morning run" --content "..." --idempotency-key run-0901 \\',
      "  --observations '[{\"metric\": \"distance\", \"value\": 5.2, \"unit\": \"km\"}]'",
    ),
  spec: {
    flags: [
      CONTEXT_ID,
      { ...SUMMARY, required: true },
      { ...CONTENT, required: true },
      { ...TYPE, defaultLabel: "note" },
      { ...IMPORTANCE, defaultLabel: "0.5" },
      TAGS,
      {
        name: "source-uri",
        type: "value",
        help: "Origin URI (e.g., file:///path/to/note.md, vault://my-vault/note)",
      },
      SOURCE_TYPE,
      {
        name: "linked-memory-ids",
        type: "value",
        help: "Comma-separated memory UUIDs to link via declared_link edges",
      },
      {
        name: "linked-source-uris",
        type: "value",
        help: "Comma-separated source URIs to resolve to memories and link",
      },
      {
        name: "details",
        type: "value",
        help:
          "Structured details as an inline JSON object. Coordinates live under the 'location' key " +
          "and must be JSON numbers, not strings: '{\"location\": {\"lat\": 35.68, \"lon\": 139.76}}'",
      },
      {
        name: "location",
        type: "value",
        help: "Shorthand for details.location: 'lat,lon' or 'lat,lon,label'",
      },
      OBSERVED_AT,
      DEDUPE,
      {
        name: "tags-normalize",
        type: "switch",
        help:
          "Store each tag under the context's established spelling; lint reports each " +
          "mapping as tag_normalized (server v0.93.0+).",
      },
      OBSERVATIONS,
      {
        name: "idempotency-key",
        type: "value",
        help:
          "Your own key for this write, required with --observations: repeat the command with the " +
          "same key and arguments and it is stored once (server v0.225.0+).",
      },
    ],
  },
  run: async (deps, args) => {
    rejectExtraArgs(args);
    const summary = requireOption(args, SUMMARY);
    const content = requireOption(args, CONTENT);
    // click.Choice: a bad value is a usage error (exit 2) before the body.
    const rawDedupe = args.values.dedupe;
    const dedupe = rawDedupe === undefined ? undefined : parseChoice(DEDUPE, rawDedupe, DEDUPE_MODES);
    const details = buildDetails(args.values.details, args.values.location);
    const tags = parseTags(args.values.tags);
    const linkedMemoryIds = parseTags(args.values["linked-memory-ids"]);
    const linkedSourceUris = parseTags(args.values["linked-source-uris"]);
    const sourceType = parseSourceType(args.values["source-type"]);
    const sourceUri = args.values["source-uri"];
    // Defaults are applied here, not left to the client, because Python
    // declares them on the option and therefore always sends them.
    const type = args.values.type ?? "note";
    const importance = optionalFloat(args, IMPORTANCE) ?? 0.5;
    const observedAt = blankToUndefined(args.values["observed-at"]);
    const tagsNormalize = args.flags.has("tags-normalize");
    // By their wire names (`measured_at`), which the client sends as given.
    const observations = parseJsonArray(args.values.observations, "--observations", OBSERVATIONS_EXAMPLE) as
      | RememberOptions["observations"]
      | undefined;
    const idempotencyKey = blankToUndefined(args.values["idempotency-key"]);

    return runClientCommand(deps, args.values["context-id"], async (client, contextId) => {
      const options: RememberOptions = {
        contextId,
        summary,
        content,
        type,
        importance,
        ...(tags ? { tags } : {}),
        ...(sourceUri !== undefined ? { sourceUri } : {}),
        ...(sourceType !== undefined ? { sourceType } : {}),
        ...(linkedMemoryIds ? { linkedMemoryIds } : {}),
        ...(linkedSourceUris ? { linkedSourceUris } : {}),
        ...(details !== undefined ? { details } : {}),
        ...(observedAt !== undefined ? { observedAt } : {}),
        ...(dedupe !== undefined ? { dedupe } : {}),
        ...(tagsNormalize ? { tagsNormalize } : {}),
        ...(observations !== undefined ? { observations } : {}),
        ...(idempotencyKey !== undefined ? { idempotencyKey } : {}),
      };
      // The client's own checks, worded as the Python CLI prints them.
      // A `duplicate_candidate` reply (`--dedupe check`) is printed with
      // exit 0: a result, not an error. The reply as sent: the Python CLI
      // prints its SDK's unchecked dict, a malformed plan_headroom included.
      return sentReply(await client.remember(pythonOptionNames(options)));
    });
  },
};

const RECALL_K = kFlag("Number of results", "5");

const VERBOSITIES: readonly RecallVerbosity[] = ["compact", "minimal", "full"];

const VERBOSITY: FlagSpec = {
  name: "verbosity",
  type: "value",
  metavar: "[compact|minimal|full]",
  help:
    "Result detail (server v0.108.0+). compact, the server default: 160-character " +
    "summaries without tags; minimal (server v0.202.0+): compact rows without score, " +
    "importance, created_at and updated_at, for a small budget; full: uncut " +
    "summaries, tags, context_summary and scope (not with a budget under 10000).",
};
const ORDERS: readonly RecallOrder[] = ["relevance", "date"];

/** Python CLI `--order` (memory-cloud v0.182.0+, #3004); sent only when given, never retried without. */
const ORDER: FlagSpec = {
  name: "order",
  type: "value",
  metavar: "[relevance|date]",
  help:
    "relevance (the server default) or date: the same results oldest first, each " +
    "with date and date_source, superseded rows included (server v0.182.0+).",
};
/**
 * Python CLI `--semantic-weight` / `--bm25-weight` (memory-cloud v0.200.0+,
 * #3149): `click.FloatRange(0.0, 1.0)`, sent only when given, never retried
 * without.
 */
const SEMANTIC_WEIGHT: FlagSpec = {
  range: { min: 0, max: 1, rangeLabel: "0.0<=x<=1.0" },
  name: "semantic-weight",
  type: "value",
  metavar: "FLOAT",
  help:
    "Hybrid weight of the semantic leg for this call only, with --bm25-weight; " +
    "the two sum to 1 (server v0.200.0+). The context's search config is unchanged.",
};
const BM25_WEIGHT: FlagSpec = {
  range: { min: 0, max: 1, rangeLabel: "0.0<=x<=1.0" },
  name: "bm25-weight",
  type: "value",
  metavar: "FLOAT",
  help: "Hybrid weight of the keyword (BM25) leg for this call only; see --semantic-weight.",
};
const HYBRID_WEIGHTS_NOTE = "note: --semantic-weight/--bm25-weight need memory-cloud 0.200.0+.";
const FULL: FlagSpec = {
  range: { min: 0, max: RECALL_FULL_MAX, rangeLabel: `0<=x<=${RECALL_FULL_MAX}`, integer: true, },
  name: "full",
  type: "value",
  metavar: "INTEGER",
  help:
    "How many top results carry content, up to 1,500 characters each " +
    "(server v0.114.0+; default: the server's, 3 unless set; 0: summaries only).",
};
/** recall's `--max-chars`: its own floor, 2000 (memory-cloud v0.202.0+, #3155). */
const MAX_CHARS: FlagSpec = {
  range: {
    min: RECALL_MAX_CHARS_MIN,
    max: MAX_CHARS_MAX,
    rangeLabel: `${RECALL_MAX_CHARS_MIN}<=x<=${MAX_CHARS_MAX}`,
    integer: true,
  },
  name: "max-chars",
  type: "value",
  metavar: "INTEGER",
  help:
    "Response budget in characters, 2000-100000 (server v0.82.0+; below 10000 " +
    "needs server v0.202.0+; default 20000).",
};
const MINIMAL_NOTE = "note: --verbosity minimal needs memory-cloud 0.202.0+.";
/**
 * Python's `_echo_small_recall_notes` budget note (python-sdk #370). The
 * refusal is read from its code only, never from the message, so the note
 * is worded to hold both for a server before 0.202.0 and for a 0.202.0+
 * deployment whose default verbosity is full.
 */
const SMALL_BUDGET_NOTE =
  "note: --max-chars under 10000 needs memory-cloud 0.202.0+, and --verbosity compact or minimal " +
  "where the server's default verbosity is full.";
/** `--verbosity minimal`'s floor in the retry note (python-sdk #370's `_RECALL_SMALL_FLOOR`). */
const RECALL_MINIMAL_FLOOR = "0.202.0";

/**
 * The recall shape arguments the CLI sends only when given, in the Python
 * CLI's order, with the memory-cloud release that declares each
 * (python-sdk #298). From 0.82.0 a server refuses an argument it does not
 * declare (`invalid_argument`) and lists it in the envelope's
 * `unknown_arguments`.
 */
const RECALL_SHAPE_ARGS = [
  { wire: "verbosity", option: "verbosity", flag: "--verbosity", floor: "0.108.0" },
  { wire: "full", option: "full", flag: "--full", floor: "0.114.0" },
  { wire: "max_chars", option: "maxChars", flag: "--max-chars", floor: "0.82.0" },
] as const;

type RecallShape = Pick<RecallOptions, "verbosity" | "full" | "maxChars">;

/**
 * The argument names an `invalid_argument` refusal lists, else `undefined`
 * — the port of `_unknown_arguments` (the Python CLI, 0.43.0).
 *
 * From memory-cloud 0.82.0 a tool refuses an argument it does not declare
 * and names it in the envelope's `unknown_arguments`, which the client
 * keeps in `KaguraError.details` (#84, the Python SDK's #299). Read from
 * there, never from the message. `undefined` when the error carries no
 * such list (another error, an older server, or `details` that is not an
 * object). Read by name, as Python reads it with `getattr`, so it works on
 * any error object.
 */
export function unknownArguments(err: unknown): string[] | undefined {
  const details = (err as { details?: unknown } | null | undefined)?.details;
  if (typeof details !== "object" || details === null || Array.isArray(details)) return undefined;
  const listed = (details as Record<string, unknown>).unknown_arguments;
  if (!Array.isArray(listed)) return undefined;
  return listed.filter((name): name is string => typeof name === "string");
}

/**
 * The recall shape arguments (wire names) to retry without after `err`;
 * `[]` means no retry — the port of `_refused_shape_args`.
 *
 * Only an `invalid_argument` refusal of a call that sent one of them
 * counts, read from the error's `code` and never from the message. The
 * server lists what it refused in `unknown_arguments`, so only those are
 * dropped: 0.108.0-0.113.x keeps `verbosity`. A refusal that lists none of
 * them is not about them. Without a readable list (`details` missing or
 * without it), every one that was sent is dropped.
 *
 * @param sent The wire names of the shape arguments the call sent.
 */
export function refusedShapeArgs(err: unknown, sent: readonly string[]): string[] {
  if ((err as { code?: unknown } | null | undefined)?.code !== "invalid_argument") return [];
  const listed = unknownArguments(err);
  if (listed === undefined) return [...sent];
  return sent.filter((name) => listed.includes(name));
}

/**
 * Whether `err` is a server refusing the hybrid weights as unknown — the
 * port of `_refuses_hybrid_weights` (#3149). A server from 0.82.0 before
 * 0.200.0 answers `invalid_argument` and lists them in
 * `unknown_arguments`; a refusal without that list may be about anything,
 * so it does not count.
 */
export function refusesHybridWeights(err: unknown): boolean {
  if ((err as { code?: unknown } | null | undefined)?.code !== "invalid_argument") return false;
  const listed = unknownArguments(err);
  return listed !== undefined && (listed.includes("semantic_weight") || listed.includes("bm25_weight"));
}

/**
 * The `note:` lines naming memory-cloud 0.202.0 when a call that sent
 * `--verbosity minimal` or a `--max-chars` under 10000 is refused with
 * `validation_error` (#3155): a server before 0.202.0 refuses either with
 * that code, which is not an `invalid_argument` and so never retried.
 */
function recallFloorNotes(err: unknown, shape: RecallShape): string[] {
  if ((err as { code?: unknown } | null | undefined)?.code !== "validation_error") return [];
  const notes: string[] = [];
  if (shape.verbosity === "minimal") notes.push(MINIMAL_NOTE);
  if (shape.maxChars !== undefined && shape.maxChars < MAX_CHARS_MIN) notes.push(SMALL_BUDGET_NOTE);
  return notes;
}

/** The recall arguments sent only when given and never retried without. */
interface RecallUnretried {
  order: boolean;
  weights: boolean;
}

/**
 * `client.recall`, retried once without the shape flags an older server
 * refused — the Python CLI's `recall` `op` (0.43.0, python-sdk #298).
 *
 * A server below 0.114.0 refuses `--full`, and below 0.108.0
 * `--verbosity` too; one retry without the ones it names, with a `note:`
 * on stderr naming each dropped flag and its floor. The retry's own error
 * propagates unchanged, and no other error is retried. `KaguraClient.recall`
 * itself never retries. The refusal is recognized by `KaguraError.code`
 * (#84), never by the message.
 *
 * `--order` and the hybrid weights are never retried without. A first
 * refusal that drops no shape flag and lists the weights gets a `note:`
 * naming their floor; a refused retry gets the `--order` and weights notes
 * for whichever of them it still sent, as the Python CLI's `op` does.
 * A `validation_error` of either call that sent `--verbosity minimal` or a
 * `--max-chars` under 10000 gets a `note:` naming 0.202.0.
 */
async function recallWithShapeFallback(
  writeError: (line: string) => void,
  call: (shape: RecallShape) => Promise<RecallResponse>,
  shape: RecallShape,
  unretried: RecallUnretried = { order: false, weights: false },
): Promise<RecallResponse> {
  let dropped: (typeof RECALL_SHAPE_ARGS)[number][];
  try {
    return await call(shape);
  } catch (e) {
    if (!(e instanceof KaguraError)) throw e;
    const sent = RECALL_SHAPE_ARGS.filter((arg) => shape[arg.option] !== undefined);
    const refused = refusedShapeArgs(
      e,
      sent.map((arg) => arg.wire),
    );
    if (refused.length === 0) {
      if (unretried.weights && refusesHybridWeights(e)) writeError(HYBRID_WEIGHTS_NOTE);
      for (const note of recallFloorNotes(e, shape)) writeError(note);
      throw e;
    }
    dropped = sent.filter((arg) => refused.includes(arg.wire));
  }
  const flags = dropped.map((arg) => arg.flag).join(", ");
  // A server that refuses --verbosity as unknown predates minimal's own
  // floor too: name 0.202.0, as the Python CLI does.
  const floorOf = (arg: (typeof dropped)[number]) =>
    arg.option === "verbosity" && shape.verbosity === "minimal" ? RECALL_MINIMAL_FLOOR : arg.floor;
  const needs = dropped.map((arg) => `${arg.flag} needs memory-cloud ${floorOf(arg)}+`).join(", ");
  writeError(
    `note: the server refused the recall (invalid_argument); retried without ${flags} (${needs}).`,
  );
  const retry: RecallShape = { ...shape };
  for (const arg of dropped) delete retry[arg.option];
  try {
    return await call(retry);
  } catch (e) {
    // The note named only shape flags; a second refusal with --order or
    // the weights still sent may be about them.
    if ((e as { code?: unknown } | null | undefined)?.code === "invalid_argument") {
      if (unretried.order) writeError("note: --order needs memory-cloud 0.182.0+.");
      if (unretried.weights) writeError(HYBRID_WEIGHTS_NOTE);
    }
    for (const note of recallFloorNotes(e, retry)) writeError(note);
    throw e;
  }
}

const recall: Command = {
  summary: "Search memories directly (without AI analysis).",
  args: "QUERY",
  description:
    "  Without --rerank/--no-rerank the server follows the context's search config\n" +
    "  (memory-cloud v0.69.0+). --rerank applies only when the context enables\n" +
    "  reranking; --no-rerank always skips it.\n\n" +
    "  The reply is printed as JSON, with each hit's content (when the server sends\n" +
    "  it) right after its summary. --verbosity, --full and --max-chars are sent\n" +
    "  only when given. A server from v0.82.0 that predates one of them refuses it\n" +
    "  (invalid_argument); the command then retries once without the ones the\n" +
    "  server lists as refused (all three it sent when the reply does not list\n" +
    "  them) and says so on stderr. --order is sent only when given and never\n" +
    "  retried without: an older server's refusal is the error.\n\n" +
    "  --semantic-weight and --bm25-weight go together and sum to 1: this\n" +
    "  search alone fuses its semantic and keyword legs with these weights\n" +
    "  (memory-cloud 0.200.0+); the reply then carries hybrid_weights. Like\n" +
    "  --order they are sent only when given and never retried without.\n\n" +
    "  --verbosity minimal, the smallest reply, and a --max-chars under 10000\n" +
    "  need memory-cloud 0.202.0+: an older server refuses them\n" +
    "  (validation_error), which is not retried, and a note on stderr names the\n" +
    "  floor. --verbosity full under --max-chars 10000 is refused before\n" +
    "  anything is sent.\n\n" +
    examples(
      'recall "FastAPI dependency injection"',
      'recall "OAuth2 implementation" -k 10',
      'recall -c dev "error handling pattern"',
      'recall "latency-sensitive lookup" --no-rerank',
      'recall "project context" --trusted-only --verbosity full',
      'recall "deploy runbook" --full 1 --max-chars 40000',
      'recall "release notes" --full 0',
      'recall "where the team meets" --order date',
      'recall "ABC-1234 waterproof" --semantic-weight 0.4 --bm25-weight 0.6',
      'recall "deploy runbook" --verbosity minimal --max-chars 2000',
    ),
  spec: {
    flags: [
      CONTEXT_ID,
      RECALL_K,
      // Python's `--rerank/--no-rerank` is one option with `default=None`;
      // here it is two switches resolved by `pairedFlag`, which keeps
      // "neither" (no use_rerank key) apart from an explicit false.
      {
        name: "rerank",
        type: "switch",
        help: "Request reranking for this call (default: follow the context's search config)",
      },
      { name: "no-rerank", type: "switch", help: "Skip reranking for this call" },
      // Python added this for its SessionStart hook. This bin installs no
      // hooks, but the flag is mirrored so the two CLIs take the same argv,
      // and its help is Python's: a hook of the user's own is the same case.
      {
        name: "trusted-only",
        type: "switch",
        help:
          "Exclude external / connector-ingested memories (filters.trust_tier=trusted; " +
          "server v0.24.0+). Use it for reads fed back to an agent, like the SessionStart hook.",
      },
      VERBOSITY,
      FULL,
      MAX_CHARS,
      ORDER,
      SEMANTIC_WEIGHT,
      BM25_WEIGHT,
    ],
  },
  run: async (deps, args) => {
    const query = requireArg(args, 0, "QUERY");
    rejectExtraArgs(args, 1);
    const k = intOr(args, RECALL_K, 5);
    // click takes the last of the pair; like `context search-config`, this
    // refuses both rather than depend on argv order.
    const useRerank = pairedFlag(args.flags.has("rerank"), args.flags.has("no-rerank"), [
      "--rerank",
      "--no-rerank",
    ]);
    const trustedOnly = args.flags.has("trusted-only");
    // click.Choice / click.IntRange: a bad value is a usage error (exit 2)
    // before anything is sent.
    const rawVerbosity = args.values.verbosity;
    const rawFull = args.values.full;
    const rawMaxChars = args.values["max-chars"];
    const shape: RecallShape = {};
    if (rawVerbosity !== undefined) shape.verbosity = parseChoice(VERBOSITY, rawVerbosity, VERBOSITIES);
    if (rawFull !== undefined) {
      shape.full = parseRanged(FULL, rawFull);
    }
    if (rawMaxChars !== undefined) {
      shape.maxChars = parseRanged(MAX_CHARS, rawMaxChars);
    }
    // The Python CLI's usage error (exit 2) before the library's check.
    if (shape.verbosity === "full" && shape.maxChars !== undefined && shape.maxChars < MAX_CHARS_MIN) {
      throw new CliUsageError(
        `--verbosity full needs --max-chars of at least ${MAX_CHARS_MIN}; ` +
          "pass --verbosity compact or minimal under it",
      );
    }
    const rawOrder = args.values.order;
    const order = rawOrder !== undefined ? parseChoice(ORDER, rawOrder, ORDERS) : undefined;
    const semanticWeight = optionalRanged(args, SEMANTIC_WEIGHT);
    const bm25Weight = optionalRanged(args, BM25_WEIGHT);
    let weights: { semanticWeight: number; bm25Weight: number } | undefined;
    try {
      weights = validateHybridWeights(semanticWeight, bm25Weight, undefined, "wire");
    } catch (e) {
      throw new CliUsageError(`--semantic-weight/--bm25-weight: ${excMessage(e)}`);
    }
    return runClientCommand(deps, args.values["context-id"], (client, contextId) =>
      recallWithShapeFallback(
        deps.writeError,
        (shapeArgs) =>
          // pythonOptionNames: a local refusal names max_chars, as
          // bootstrap's does.
          client.recall(
            pythonOptionNames({
              contextId,
              query,
              k,
              ...(useRerank !== undefined ? { useRerank } : {}),
              ...(trustedOnly ? { filters: { trust_tier: "trusted" } } : {}),
              ...shapeArgs,
              ...(order !== undefined ? { order } : {}),
              // #3149: the same rule — only when given.
              ...(weights ?? {}),
            }),
          ),
        shape,
        { order: order !== undefined, weights: weights !== undefined },
      ),
    );
  },
};

const reference: Command = {
  summary: "Get full details of a specific memory.",
  description: examples('reference -m "abc-123-def"', 'reference -c dev -m "abc-123-def"'),
  spec: {
    flags: [CONTEXT_ID, { ...MEMORY_ID, required: true, help: "Memory ID to get full details" }],
  },
  run: async (deps, args) => {
    rejectExtraArgs(args);
    const memoryId = requireOption(args, MEMORY_ID);
    // The raw reply, printed as the Python CLI prints its unchecked dict;
    // `reference()` would refuse one without a `memory` object.
    return runClientCommand(deps, args.values["context-id"], (client, contextId) =>
      client.callRawTool("reference", { context_id: contextId, memory_id: memoryId }),
    );
  },
};

/**
 * `-k` with no default of its own since the Python CLI 0.44.0: `--ids`
 * refuses it, so "not given" must stay apart from 10.
 */
const FORGET_K = kFlag("Max memories to delete in query mode (default 10)");

const FORGET_IDS: FlagSpec = {
  name: "ids",
  type: "value",
  help:
    "Comma-separated memory IDs to delete in one call, 1-50 (server v0.117.0+); " +
    "prints one result row per id",
};

const forget: Command = {
  summary: "Delete memories (soft delete).",
  description:
    "  Deleted memories stay recoverable until the deployment's cleanup window\n" +
    "  passes (CLEANUP_DELETED_MEMORIES_RETENTION_DAYS, 30 days by default):\n" +
    "  kagura-memory restore MEMORY_ID brings one back (server v0.208.0+).\n\n" +
    "  Use --memory-id for specific deletion, --ids for several specific memories\n" +
    "  in one call, or --query for bulk deletion. The server refuses --query while\n" +
    "  recall is degraded (keyword-only). --ids reports each id as deleted, skipped\n" +
    "  (not found or not yours) or error; resend the ids whose error is\n" +
    "  not_attempted.\n\n" +
    examples(
      'forget -m "abc-123-def"',
      'forget --ids "abc-123-def,fed-321-cba"',
      'forget -q "outdated test data" -k 5',
      'forget -c dev -m "memory-uuid"',
    ),
  spec: {
    flags: [
      CONTEXT_ID,
      { ...MEMORY_ID, help: "Memory ID to delete (specific deletion)" },
      { name: "query", short: "q", type: "value", help: "Query to find memories to delete (bulk deletion)" },
      FORGET_K,
      FORGET_IDS,
    ],
  },
  run: async (deps, args) => {
    rejectExtraArgs(args);
    const memoryId = args.values["memory-id"];
    const query = args.values.query;
    // Converted first, as click does `type=int`: a bad -k exits 2 even
    // when neither --memory-id nor --query was given.
    const rawK = args.values.k;
    const k = rawK === undefined ? undefined : parseIntOption(FORGET_K, rawK);
    const rawIds = args.values.ids;
    if (rawIds !== undefined) {
      // Each a ClickException in Python: exit 1, before any request.
      const ids = parseTags(rawIds);
      if (ids === undefined) throw new CliError("--ids needs at least one memory ID");
      if (memoryId || query) throw new CliError("Use only one of --memory-id, --ids or --query");
      if (k !== undefined) throw new CliError("-k applies to --query only, not to --ids");
      return runForgetByIds(deps, args.values["context-id"], ids);
    }
    if (!memoryId && !query) {
      // ClickException, not UsageError: exit 1, matching Python.
      throw new CliError("Either --memory-id or --query is required (or --ids)");
    }
    return runClientCommand(
      deps,
      args.values["context-id"],
      (client, contextId) =>
        client.forget({
          contextId,
          ...(memoryId !== undefined ? { memoryId } : {}),
          ...(query !== undefined ? { query } : {}),
          k: k ?? 10,
        }),
      // memory-cloud v0.211.0+: a memory deleted from another context.
      { footer: forgetMismatchNote },
    );
  },
};

/**
 * `restore MEMORY_ID` (memory-cloud v0.208.0+, #3216): the MCP tool
 * `restore_memory`, printed as the client's `RestoreMemoryResult` dump, with
 * forget's error reporting. No default context: `forget` deletes by id in
 * any context, so `--context-id` is a filter, sent only when given, and
 * `.kagura.json`'s `context_id` is never read.
 */
const restore: Command = {
  summary: "Bring back one memory forget deleted (server v0.208.0+).",
  args: "MEMORY_ID",
  description:
    "  Brings back a memory that forget deleted, possible until the deployment's\n" +
    "  cleanup purge removes the deleted memory (30 days by default). No default\n" +
    "  context applies: without --context-id the memory is restored wherever it\n" +
    "  lives, and the reply names that context. Graph edges do not come back.\n" +
    "  restored: false means it was not deleted (nothing changed).\n\n" +
    examples("restore MEMORY_UUID", "restore MEMORY_UUID -c CTX_UUID"),
  spec: {
    flags: [
      {
        ...CONTEXT_ID,
        help: "Only if the memory is in this context (no default from .kagura.json)",
      },
    ],
  },
  run: async (deps, args) => {
    const memoryId = requireArg(args, 0, "MEMORY_ID");
    rejectExtraArgs(args, 1);
    // A filter, sent whenever the flag is given: the server refuses an empty
    // one (invalid_context_id_format) instead of restoring in any context.
    const contextId = args.values["context-id"];
    return runClientCommand(
      deps,
      undefined,
      (client) =>
        client.restoreMemory(
          pythonOptionNames({ memoryId, ...(contextId !== undefined ? { contextId } : {}) }),
        ),
      {
        needsContext: false,
        format: (result) => formatDumpsJson(modelDumpOf(result, RESTORE_MEMORY_RESULT, "restore_memory")),
      },
    );
  },
};

/**
 * `update-memory --details`, with Python 0.42.0's help (python-sdk #247):
 * without --merge-details the payload replaces the memory's details.
 */
const UPDATE_DETAILS: FlagSpec = {
  name: "details",
  type: "value",
  help:
    "Structured details as an inline JSON object. Coordinates live under the 'location' key and " +
    "must be JSON numbers, not strings: '{\"location\": {\"lat\": 35.68, \"lon\": 139.76}}'. " +
    "Without --merge-details this REPLACES the memory's details wholesale ('{}' clears them).",
};
const UPDATE_LOCATION: FlagSpec = {
  name: "location",
  type: "value",
  help:
    "Shorthand for details.location: 'lat,lon' or 'lat,lon,label'. Without --merge-details this " +
    "replaces the memory's details with just the location. The location object is always " +
    "replaced whole, label included: re-send 'lat,lon,label' to keep one.",
};

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * The memory's current `details` for `update-memory`'s merge fallback: the
 * port of `_current_details_for_merge` (src/kagura_memory/cli.py, 0.44.0).
 * Only on a server without `details_patch` (before memory-cloud 0.140.0); a
 * newer one merges `--merge-details` / `--details-patch` in one call.
 *
 * `null` or absent details are `{}`. Anything short of the whole object is
 * refused, because merging onto a partial read would drop the keys that
 * were not returned: memory-cloud 0.78.0+ bounds a reference reply and puts
 * `details_omitted` / `details_total_chars` markers in place of a large
 * `details` (a paging caller gets `details_json` slices instead). A truthy
 * `details_omitted`, a `details_json` page, or a size without the `details`
 * key itself can only mean a bounded read.
 *
 * An absent key with no marker is read as null details only because this
 * `reference()` call sends no `fields` selection; one that does must keep
 * "details" in it, or this would merge onto `{}`.
 *
 * `details_total_chars` is printed when it is an integer. JSON.parse cannot
 * tell `24000.0` from `24000`, which Python (an `int` check) leaves out.
 *
 * @param flag The option the messages are about.
 * @throws CliError (exit 1) when the reply carries no memory object, its
 *   details were omitted or paged, or they are not a JSON object.
 */
export async function currentDetailsForMerge(
  client: KaguraClient,
  contextId: string,
  memoryId: string,
  flag = "--merge-details",
): Promise<Record<string, unknown>> {
  // The raw reply (domain errors still thrown), so the refusals below word
  // a reply without a memory object as the Python CLI does, where
  // `reference()` would throw its own KaguraResponseError first. No
  // `fields` selection is sent (see above).
  const memory: unknown = (await client.callRawTool("reference", { context_id: contextId, memory_id: memoryId }))
    .memory;
  if (!isPlainObject(memory)) {
    throw new CliError(`${flag}: the reference reply carried no memory object`);
  }
  if (
    pyTruthy(memory.details_omitted) ||
    "details_json" in memory ||
    (!("details" in memory) && "details_total_chars" in memory)
  ) {
    const total = memory.details_total_chars;
    const size = typeof total === "number" && Number.isInteger(total) ? ` (${total} characters)` : "";
    throw new CliError(
      `${flag}: the memory's current details could not be read in full${size}; ` +
        "the server bounds a reference reply and this CLI cannot page it yet. Send the " +
        `complete object with --details and without ${flag} (the MCP reference ` +
        "tool returns the whole object with max_chars up to 100000 or details_offset " +
        "paging).",
    );
  }
  const current = memory.details;
  if (current === undefined || current === null) return {};
  if (!isPlainObject(current)) {
    throw new CliError(`${flag}: the memory's current details are not a JSON object`);
  }
  return current;
}

/**
 * What `details_patch` makes of `current`: a shallow merge into a new
 * object, `null` deleting a key — the server's rule
 * (`MemoryService._merge_details_patch`, memory-cloud v0.140.0) for the
 * read-then-write fallback on a server without it; Python's
 * `_apply_details_patch`. A top-level `observedAt` lands in the merged
 * details, as the server folds it into the patch, so a stored
 * `observed_at` cannot contradict it.
 */
export function applyDetailsPatch(
  current: Record<string, unknown>,
  patch: Record<string, unknown>,
  observedAt: string | undefined,
): Record<string, unknown> {
  const merged = { ...current };
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) {
      delete merged[key];
    } else {
      merged[key] = value;
    }
  }
  if (observedAt !== undefined) merged.observed_at = observedAt;
  return merged;
}

/** memory-cloud refuses an undeclared argument from 0.82.0 (#1742); an older server ignores it. */
const REFUSES_UNKNOWN_ARGUMENTS_SINCE: readonly [number, number, number] = [0, 82, 0];

/**
 * Whether `err` is a server refusing `details_patch`, and nothing else, as
 * unknown — Python's `_details_patch_refused`.
 *
 * memory-cloud 0.82.0-0.139.x answers `invalid_argument` and lists the
 * arguments it does not declare in `unknown_arguments` (#1742); read from
 * the code and that list, never the message. Without the list, or with
 * another argument in it (which the fallback would send again), the error
 * stands, so a write is never retried on a guess.
 */
export function detailsPatchRefused(err: unknown): boolean {
  if (!(err instanceof KaguraError) || err.code !== "invalid_argument") return false;
  const listed = unknownArguments(err);
  return listed !== undefined && listed.length > 0 && listed.every((name) => name === "details_patch");
}

const MERGE_DETAILS: FlagSpec = {
  name: "merge-details",
  type: "switch",
  help:
    "Merge --details/--location into the memory's current details, top-level keys only, so " +
    "unmentioned keys are kept; a null value deletes a key. One call (details_patch, server " +
    "v0.140.0+). Needs --memory-id and one of --details/--location.",
};

const DETAILS_PATCH: FlagSpec = {
  name: "details-patch",
  type: "value",
  help:
    "JSON object merged into the stored details, top-level keys only; a null value deletes " +
    "the key: '{\"status\": \"done\", \"assignee\": null}'. Needs --memory-id; not with " +
    "--details/--location/--merge-details (server v0.140.0+)",
};

const EXPECTED_VERSION: FlagSpec = {
  range: { min: 1, max: Number.POSITIVE_INFINITY, rangeLabel: "x>=1", integer: true, },
  name: "expected-version",
  type: "value",
  metavar: "INTEGER RANGE",
  help:
    "Apply the update only while the memory is at this version (the 'version' that reference " +
    "prints); else nothing is written and the current version is printed (server v0.113.0+)",
};

/** The update-memory edit the flags build, every field omitted unless given. */
type MemoryEdit = Omit<UpdateMemoryOptions, "contextId" | "details" | "detailsPatch">;

/**
 * `update-memory`'s `details_patch` call and its fallbacks — the Python
 * CLI's `op` (0.44.0, python-sdk #302 and #247).
 *
 * One call carries the patch (memory-cloud 0.140.0+). A server of
 * 0.82.0-0.139.x refuses it (`invalid_argument` listing exactly
 * `details_patch`), having written nothing: the memory is read with
 * `reference()` and the merged object written with the other edits. A
 * server before 0.82.0 ignores it and answers without `version`; that is
 * confirmed with `GET /api/v1/system/info` before anything is written
 * again, then the merged details go in a second call, and the command
 * exits 1 naming each other new flag that server ignored. A reply without
 * `version` from any other server (or an unreadable version) writes
 * nothing more and exits 1.
 */
async function updateWithPatch(
  deps: { write: (line: string) => void; writeError: (line: string) => void },
  client: KaguraClient,
  contextId: string,
  memoryId: string,
  patch: Record<string, unknown>,
  flag: string,
  edit: MemoryEdit,
): Promise<UpdateMemoryResult> {
  const observedAt = typeof edit.observedAt === "string" ? edit.observedAt : undefined;
  const mergeViaReference = async (note: string, write: MemoryEdit): Promise<UpdateMemoryResult> => {
    deps.writeError(
      `note: --details-patch/--merge-details in one call needs memory-cloud 0.140.0+; this server ${note}`,
    );
    const current = await currentDetailsForMerge(client, contextId, memoryId, flag);
    const details = applyDetailsPatch(current, patch, observedAt);
    return sentReply(await client.updateMemory(pythonOptionNames({ contextId, ...write, details })));
  };

  let result: UpdateMemoryResult;
  try {
    result = sentReply(await client.updateMemory(pythonOptionNames({ contextId, ...edit, detailsPatch: patch })));
  } catch (e) {
    if (!detailsPatchRefused(e)) throw e;
    // 0.82.0-0.139.x refused the call: nothing was written.
    return mergeViaReference("refused it, merging via reference() instead.", edit);
  }
  if ("version" in result) return result;
  // Only a server before 0.82.0 (which ignores an argument it does not
  // declare) succeeds without a version (0.113.0+): the other edits were
  // applied and the details were not. Confirm the version before writing
  // again: a reply without one from any other server is not understood,
  // and merging onto it could undo what it did.
  let older: boolean;
  let probe: string;
  try {
    const info = await client.getServerInfo();
    older = meetsMinimum(info.version, REFUSES_UNKNOWN_ARGUMENTS_SINCE) === false;
    probe = `reports version ${String(info.version)}`;
  } catch (e) {
    if (!(e instanceof KaguraError)) throw e;
    older = false;
    probe = `its version could not be read (${excMessage(e)})`;
  }
  if (!older) {
    throw new CliError(
      `the server answered update_memory without 'version' and ${probe}, ` +
        `so whether it applied ${flag} cannot be confirmed. Nothing more was ` +
        "written, but the call's other changes may have been: read the " +
        "memory with `kagura-memory reference` before trying again.",
    );
  }
  const merged = await mergeViaReference(
    "ignored it (before 0.82.0), merging via reference() in a second call.",
    { memoryId },
  );
  // The same server ignored the other arguments it does not know too.
  const dropped = (
    [
      ["--add-tag", edit.addTags !== undefined],
      ["--remove-tag", edit.removeTags !== undefined],
      ["--expected-version", edit.expectedVersion !== undefined],
      ["--accept-supersede-candidate", edit.acceptSupersedeCandidate === true],
      ["--observed-at", observedAt !== undefined],
    ] as const
  )
    .filter(([, given]) => given)
    .map(([name]) => name);
  if (dropped.length === 0) return merged;
  deps.write(formatJson(merged));
  const observedNote =
    observedAt !== undefined
      ? " (--observed-at went into details.observed_at only, which this server does not read)"
      : "";
  throw new CliError(
    `the server (before memory-cloud 0.82.0) ignored ${dropped.join(", ")}${observedNote}. ` +
      "Both writes happened (the first call applied the other changes, the second the " +
      "merged details); those flags need a newer server, so check the memory with " +
      "`kagura-memory reference` before editing it again.",
  );
}

/** Repeated tag flags, blanks dropped and each stripped as Python strips; `undefined` when none is left. */
function tagList(values: readonly string[] | undefined): string[] | undefined {
  const tags = (values ?? []).map(pyStrip).filter((tag) => tag);
  return tags.length > 0 ? tags : undefined;
}

const updateMemory: Command = {
  summary: "Update an existing memory or upsert by external ID.",
  description:
    "  Use --memory-id for in-place update, or --external-id for upsert.\n\n" +
    "  --details REPLACES the memory's details wholesale — the server does not\n" +
    "  deep-merge — so a bare --location without --merge-details drops every other\n" +
    "  details key (including the resource_id an --external-id upsert stores there:\n" +
    "  without it the next upsert of that id creates a new memory instead of\n" +
    "  replacing this one), and '{}' clears them. --merge-details sends\n" +
    "  --details/--location as a details_patch: the server merges their top-level\n" +
    "  keys over the current details in one call, keeps the keys they do not\n" +
    "  mention, and deletes a key given as null ('\"location\": null' too).\n" +
    "  --details-patch sends a patch you write yourself. On a server before memory-cloud\n" +
    "  0.140.0 either falls back to reading the memory first with reference()\n" +
    "  and writing the merged object: two calls, not one atomic update (--expected-version\n" +
    "  still guards the write on 0.113.0+), and the read counts in the\n" +
    "  memory's access stats. A server before 0.82.0 ignores the patch instead of\n" +
    "  refusing it; the command confirms that version first, writes the merged\n" +
    "  details in a second call, and exits 1 naming any other new flag that server\n" +
    "  ignored (--add-tag, --remove-tag, --expected-version, --observed-at).\n" +
    "  Coordinates must be JSON numbers, not strings: the server rejects string-typed\n" +
    "  lat/lon with a 422 by design.\n\n" +
    "  --add-tag/--remove-tag edit the stored tags without resending them, and\n" +
    "  --expected-version makes the update fail, writing nothing, when another edit\n" +
    "  landed since you read the memory.\n\n" +
    examples(
      'update-memory -m MEM_UUID -s "updated summary"',
      'update-memory --external-id ext-key -s "summary" --content "..." -t note',
      "update-memory -m MEM_UUID --dismiss-supersede-candidate",
      "update-memory -m MEM_UUID --accept-supersede-candidate",
      "update-memory -m MEM_UUID --add-tag status:done --remove-tag status:open \\",
      "  --details-patch '{\"status\": \"done\"}' --expected-version 3",
      "update-memory -m MEM_UUID \\",
      "  --details '{\"location\": {\"lat\": 35.68, \"lon\": 139.76}, \"client\": \"acme\"}'",
      "update-memory -m MEM_UUID --merge-details \\",
      '  --location "35.68,139.76,Tokyo HQ"',
    ),
  spec: {
    flags: [
      CONTEXT_ID,
      { ...MEMORY_ID, help: "Memory UUID to update in-place" },
      { name: "external-id", type: "value", help: "External ID for upsert lookup" },
      { ...SUMMARY, help: "Updated summary" },
      { ...CONTENT, help: "Updated content" },
      { ...TYPE, help: "Updated memory type" },
      { ...IMPORTANCE, help: "Updated importance 0.0-1.0" },
      { ...TAGS, help: "Comma-separated tags (replaces the whole list)" },
      {
        name: "add-tag",
        type: "multiple",
        help:
          "Tag to add to the stored list, keeping the others (repeatable; not with --tags; " +
          "server v0.140.0+)",
      },
      {
        name: "remove-tag",
        type: "multiple",
        help:
          "Tag to remove from the stored list; one that is not there is ignored " +
          "(repeatable; not with --tags; server v0.140.0+)",
      },
      {
        name: "dismiss-supersede-candidate",
        type: "switch",
        help:
          "Reject this memory's supersede_candidate suggestion (needs --memory-id; " +
          "server v0.65.0+, older servers drop it silently)",
      },
      {
        name: "accept-supersede-candidate",
        type: "switch",
        help:
          "Accept this memory's supersede_candidate: the candidate is shadowed by a " +
          "supersedes edge. Needs --memory-id and no field edits in the same call " +
          "(server v0.126.0+)",
      },
      EXPECTED_VERSION,
      {
        ...OBSERVED_AT,
        help:
          "When the fact held: YYYY-MM-DD or an ISO 8601 datetime (naive = UTC). " +
          "Alone it changes only details.observed_at (server v0.127.0+)",
      },
      UPDATE_DETAILS,
      UPDATE_LOCATION,
      MERGE_DETAILS,
      DETAILS_PATCH,
    ],
  },
  run: async (deps, args) => {
    rejectExtraArgs(args);
    const memoryId = args.values["memory-id"];
    const externalId = args.values["external-id"];
    const dismissSupersedeCandidate = args.flags.has("dismiss-supersede-candidate");
    const acceptSupersedeCandidate = args.flags.has("accept-supersede-candidate");
    const mergeDetails = args.flags.has("merge-details");
    // Click converts `type=float` and `IntRange(min=1)` before the function
    // body runs, so a bad -i or --expected-version is a usage error (exit 2)
    // even when the checks below would fail.
    const importance = optionalFloat(args, IMPORTANCE);
    const expectedVersion = optionalRanged(args, EXPECTED_VERSION);
    if (!memoryId && !externalId) {
      throw new CliError("Either --memory-id or --external-id is required");
    }
    if (memoryId && externalId) {
      throw new CliError("Provide only one of --memory-id or --external-id");
    }
    const addTags = tagList(args.many["add-tag"]);
    const removeTags = tagList(args.many["remove-tag"]);
    // `_parse_json_object` as Python calls it: a usage error (exit 2) before
    // the --external-id check.
    let patch = parseJsonObject(args.values["details-patch"], "--details-patch");
    // Python tests `external_id` for truthiness; this tests for presence,
    // as `updateMemory` does, because an empty `--external-id=` still goes
    // out as external_id and the server refuses it beside a memory id.
    if (externalId !== undefined) {
      const inPlaceOnly = (
        [
          ["--dismiss-supersede-candidate", dismissSupersedeCandidate],
          ["--accept-supersede-candidate", acceptSupersedeCandidate],
          ["--merge-details", mergeDetails],
          ["--details-patch", patch !== undefined],
          ["--add-tag", addTags !== undefined],
          ["--remove-tag", removeTags !== undefined],
          ["--expected-version", expectedVersion !== undefined],
        ] as const
      )
        .filter(([, given]) => given)
        .map(([flag]) => flag);
      if (inPlaceOnly.length > 0) {
        const verb = inPlaceOnly.length === 1 ? "requires" : "require";
        throw new CliError(`${inPlaceOnly.join(", ")} ${verb} --memory-id (not --external-id)`);
      }
    }
    const tags = parseTags(args.values.tags);
    if (tags !== undefined && (addTags !== undefined || removeTags !== undefined)) {
      throw new CliError(
        "--tags replaces the whole list; --add-tag/--remove-tag edit it. Use one or the other.",
      );
    }
    // Port of `_build_details` as update_memory calls it (cli.py): a usage
    // error (exit 2) before anything is sent; blank is unset (leave details
    // alone), '{}' clears them.
    let details = buildDetails(args.values.details, args.values.location);
    if (patch !== undefined && (details !== undefined || mergeDetails)) {
      throw new CliError("--details-patch cannot be combined with --details/--location/--merge-details");
    }
    let flag = "--details-patch";
    if (mergeDetails) {
      if (details === undefined) {
        throw new CliError("--merge-details needs --details or --location");
      }
      [patch, details, flag] = [details, undefined, "--merge-details"];
    }
    const observedAt = blankToUndefined(args.values["observed-at"]);
    const summary = args.values.summary;
    const content = args.values.content;
    const type = args.values.type;
    // Every field is omitted unless given: an absent key means "leave
    // unchanged", so forwarding undefined defaults would silently
    // overwrite the stored value.
    const edit: MemoryEdit = {
      ...(memoryId !== undefined ? { memoryId } : {}),
      ...(externalId !== undefined ? { externalId } : {}),
      ...(summary !== undefined ? { summary } : {}),
      ...(content !== undefined ? { content } : {}),
      ...(type !== undefined ? { type } : {}),
      ...(importance !== undefined ? { importance } : {}),
      ...(tags ? { tags } : {}),
      ...(addTags ? { addTags } : {}),
      ...(removeTags ? { removeTags } : {}),
      ...(dismissSupersedeCandidate ? { dismissSupersedeCandidate } : {}),
      ...(acceptSupersedeCandidate ? { acceptSupersedeCandidate } : {}),
      ...(expectedVersion !== undefined ? { expectedVersion } : {}),
      ...(observedAt !== undefined ? { observedAt } : {}),
    };

    return runClientCommand(deps, args.values["context-id"], async (client, contextId) => {
      const options: UpdateMemoryOptions = {
        contextId,
        ...edit,
        ...(details !== undefined ? { details } : {}),
        ...(patch !== undefined ? { detailsPatch: patch } : {}),
      };
      // A NaN or infinity in the patch, refused as Python's httpx refuses
      // to send it, never sent as the `null` that deletes a key.
      if (patch !== undefined) refuseNonFinite([patch]);
      // The client's own checks, worded as the Python CLI prints them.
      // The reply as sent, as on `remember`.
      if (patch === undefined) return sentReply(await client.updateMemory(pythonOptionNames(options)));
      // A patch without --memory-id was refused above.
      return updateWithPatch(deps, client, contextId, memoryId!, patch, flag, edit);
    });
  },
};

const DEPTH: FlagSpec = {
  name: "depth",
  short: "d",
  type: "value",
  metavar: "INTEGER",
  help: "Traversal depth 1-5",
  defaultLabel: "2",
};
const MIN_WEIGHT: FlagSpec = {
  name: "min-weight",
  short: "w",
  type: "value",
  metavar: "FLOAT",
  help: "Min edge weight",
  defaultLabel: "0.05",
};

const explore: Command = {
  summary: "Explore related memories via Neural Memory graph.",
  description: examples('explore -m "abc-123-def"', 'explore -c dev -m "abc-123" --depth 3'),
  spec: {
    flags: [
      CONTEXT_ID,
      { ...MEMORY_ID, required: true, help: "Seed memory ID to explore from" },
      DEPTH,
      MIN_WEIGHT,
    ],
  },
  run: async (deps, args) => {
    rejectExtraArgs(args);
    const memoryId = requireOption(args, MEMORY_ID);
    // The documented 1-5 range is not enforced locally in Python either —
    // plain `type=int`, so the server is what rejects an absurd depth.
    const depth = intOr(args, DEPTH, 2);
    const minWeight = optionalFloat(args, MIN_WEIGHT) ?? 0.05;
    return runClientCommand(deps, args.values["context-id"], (client, contextId) =>
      client.explore({ contextId, memoryId, depth, minWeight }),
    );
  },
};

export const MEMORY_COMMANDS: Record<string, Command> = {
  remember,
  recall,
  reference,
  forget,
  restore,
  "update-memory": updateMemory,
  explore,
};
