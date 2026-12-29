/** Low-level client for Kagura Memory Cloud MCP tools (port of client.py). */

import { buildBootstrapPayload } from "./agentBootstrap.js";
import type { GetAgentBootstrapOptions } from "./agentBootstrap.js";
import { resolveAuth } from "./auth/resolve.js";
import type { AuthProvider } from "./auth/types.js";
import {
  excMessage,
  KaguraConnectionError,
  KaguraError,
  KaguraNotFoundError,
  KaguraPartialRollbackError,
  KaguraPermissionError,
  KaguraResponseError,
  KaguraStoreTurnsNoticeError,
  KaguraStoreTurnsOffError,
  // Referenced only from JSDoc {@link} on the plan-gated options.
  KaguraCapacityLockedError,
  KaguraFeatureNotAvailableError,
  KaguraQuotaError,
  KaguraVersionConflictError,
} from "./errors.js";
import {
  annotateServerError,
  baseUrlFromMcp,
  detailOf,
  bodyRetryAfter,
  ErrorBody,
  gateError,
  insufficientScopeFrom,
  isRecord,
  MCP_GATE_CODES,
  mcpEnvelopeFields,
  mcpSessionExpired,
  mcpSessionHeader,
  REST_GATE_CODES,
  responseRetryAfter,
  sanitizeServerDetail,
  SDK_VERSION,
  serverErrorFieldsOf,
  throwForKaguraStatus,
  validateHttpsUrl,
  versionConflictError,
} from "./http.js";
import type {
  AccountWorkspaceList,
  Agent,
  AgentBinding,
  AgentBootstrapResponse,
  ContextInfo,
  DedupeMode,
  DuplicatesResponse,
  Edge,
  EmbeddingModelsResponse,
  EmbeddingStatus,
  ListContextsResponse,
  ListTagsResponse,
  LoadGuardrailsResponse,
  MeasurementAggregate,
  MeasurementList,
  MeasurementMetric,
  MeasurementMetricList,
  MeasurementObservation,
  MeasurementPeriod,
  MeasurementResult,
  MeasurementSeries,
  MeasurementUnitMode,
  MemoryListResponse,
  // Referenced only from JSDoc {@link} on the details/recallNearby options.
  MemoryLocation,
  MemoryStatsResponse,
  // Referenced only from JSDoc {@link} on recallNearby.
  NearbyMemory,
  RecallNearbyResponse,
  RecallResponse,
  // Referenced only from JSDoc {@link} on the recall options.
  RecallResult,
  // RecallDateSource is referenced only from JSDoc {@link} on
  // RecallOptions.order; RecallOrder is that option's type.
  RecallDateSource,
  RecallOrder,
  RecallVerbosity,
  ReferenceField,
  ReferenceResponse,
  RememberResult,
  RollbackResult,
  RollbackSummary,
  SearchConfig,
  SeriesBucket,
  ServerInfo,
  SleepReport,
  SleepReportDetail,
  TagInfo,
  // Referenced only from JSDoc {@link} on the details options.
  ToolTrigger,
  UpdateMemoryResult,
  UsageInfo,
} from "./models.js";
import { JsonNestingError, mergeJsonObjects, parseJsonLossless } from "./losslessJson.js";
import { pathSegment } from "./pathSegment.js";
import { retainModelDump } from "./modelDumpView.js";
import { RECALL_FULL_MAX, RECALL_MAX_CHARS_MIN, validateIntRange, validateMaxChars } from "./responseBudget.js";
import {
  DUPLICATES_RESPONSE,
  EMBEDDING_MODELS_RESPONSE,
  EMBEDDING_STATUS,
  MEMORY_STATS_RESPONSE,
  ROLLBACK_RESULT,
  ROLLBACK_SUMMARY,
  SLEEP_REPORT_DETAIL,
  SLEEP_REPORT_WITHHELD_LENIENT_KEYS,
  readModel,
  SERVER_INFO,
  type Model,
} from "./pyModels.js";
import { hasLoneSurrogate, STRING_UNICODE } from "./pydanticNumber.js";
import { meetsMinimum, requireVersion } from "./versionCheck.js";
import { pyStrip, uuidOrNone } from "./pyCompat.js";
// Session tools (#86).
import { KaguraPartialSessionRollbackError } from "./errors.js";
import type {
  BootstrapComponentName,
  BootstrapFormat,
  BootstrapResponse,
  ChangesSinceResponse,
  ForgetBatchResult,
  ForgetResult,
  GuideResponse,
  RestoreMemoryResult,
  ListMatchingResponse,
  ListOrderBy,
  RememberBatchResult,
  RevisionsPage,
  SessionRollbackBlocked,
  SessionRollbackResult,
  SessionRollbackSummary,
  StoreTurns,
  StoreTurnsBlock,
  StoreTurnsNoticeReply,
  ToolDescriptions,
} from "./models.js";
import {
  ACCOUNT_WORKSPACE_LIST,
  BATCH_LINT_ENTRY,
  BOOTSTRAP_RESPONSE,
  CHANGES_SINCE_RESPONSE,
  FORGET_BATCH_RESULT,
  GUIDE_RESPONSE,
  LIST_MATCHING_RESPONSE,
  PLAN_HEADROOM_NOTICE,
  readableEntries,
  REMEMBER_BATCH_RESULT,
  RESTORE_MEMORY_RESULT,
  REVISIONS_PAGE,
  readablePairs,
  SERVICE_NOTICE,
  SERVICE_NOTICE_LENIENT_KEYS,
  SLEEP_QUESTION,
  SLEEP_QUESTION_LENIENT_KEYS,
  SESSION_ROLLBACK_BLOCKED,
  SESSION_ROLLBACK_RESULT,
  SESSION_ROLLBACK_SUMMARY,
  STORE_TURNS,
  TOOL_DESCRIPTIONS,
} from "./pyModels.js";
import { MAX_CHARS_MAX, MAX_CHARS_MIN } from "./responseBudget.js";
import { isSet, pyFloatRepr, pyRepr, pyStr, pyTypeName } from "./python.js";
import {
  ResponseReader,
  laxBool,
  laxFloat,
  laxInt,
  laxStr,
  nullable,
  responseShapeError,
  type Coercer,
  type Loc,
} from "./responseShape.js";

/**
 * The memory-cloud server version this SDK targets and was tested against.
 *
 * The check is opt-in: callers must explicitly invoke
 * {@link KaguraClient.checkServerVersion} to log an advisory warning when
 * the connected server is older. Plain construction and tool calls never
 * throw on version mismatch. An older server still answers, but it may
 * silently ignore options it predates, omit fields it predates, and report
 * a tool it predates as not found; the methods say which server version
 * a feature needs.
 */
export const MIN_SERVER_VERSION = "0.75.0";

/** Parsed once, so a malformed {@link MIN_SERVER_VERSION} fails at import. */
const MIN_SERVER_VERSION_TRIPLE = requireVersion(MIN_SERVER_VERSION, "MIN_SERVER_VERSION");

/**
 * The advisory {@link KaguraClient.checkServerVersion} logs: a warning when
 * `version` is below {@link MIN_SERVER_VERSION}, and nothing for one that
 * meets it or cannot be compared. `doctor` gives it after its own read of
 * the body, as Python's `check_server_version` does after its model's.
 *
 * @param warn Where the warning goes (`KaguraClientOptions.warn`); default
 *   `console.warn`.
 * @internal Not exported from the package entry point.
 */
export function warnBelowMinimum(
  version: unknown,
  warn: (message: string) => void = (message) => console.warn(message),
): void {
  if (meetsMinimum(version, MIN_SERVER_VERSION_TRIPLE) === false) {
    warn(
      `Server version ${String(version)} is below the SDK's tested minimum ` +
        `${MIN_SERVER_VERSION}. Some features may not work; older servers ` +
        "may silently ignore unknown parameters.",
    );
  }
}

/**
 * A context id as its path segment in a REST route: percent-encoded, and
 * refused when it is `.`, `..` or empty (#66, see {@link pathSegment}).
 */
function contextSegment(contextId: string): string {
  return pathSegment(contextId, "contextId", "a context id");
}

/**
 * A refusal of the `store-turns` REST route (memory-cloud v0.193.0+, #3091)
 * as its typed error, or `null` to leave it to the plain status mapping:
 *
 * - `409` with `reason` `store_turns_notice_required` →
 *   {@link KaguraStoreTurnsNoticeError} with the notice and its version
 *   (a server from v0.193.0 to v0.194.x; the SDK no longer sends the
 *   turn-on that drew it);
 * - a plan or deployment gate (`403 FEAT-001`) or a quota →
 *   {@link KaguraFeatureNotAvailableError} / {@link KaguraQuotaError};
 * - another `403` (not the owner, an agent credential) →
 *   {@link KaguraPermissionError};
 * - `404` → {@link KaguraNotFoundError};
 * - another `409` (`reason` `store_turns_private_only`, …) → a
 *   {@link KaguraError}.
 *
 * Each keeps the body's code and `details`; the message is the server's
 * own, scrubbed of credential markers.
 */
function storeTurnsRestError(status: number, headers: Headers, body: ErrorBody): KaguraError | null {
  const fields = body.fields;
  if (status === 403 && insufficientScopeFrom(headers, fields) !== null) {
    // The OAuth scope refusal: the plain mapping's KaguraAuthError.
    return null;
  }
  const message = statusText(status, sanitizeServerDetail(body.detail));
  const keep = <E extends KaguraError>(err: E): E =>
    fields === null ? err : annotateServerError(err, fields[0], fields[1]);
  if (status === 409 && fields !== null && fields[1].reason === "store_turns_notice_required") {
    const notice = fields[1].notice;
    const version = fields[1].notice_version;
    return keep(
      new KaguraStoreTurnsNoticeError(
        message,
        typeof notice === "string" ? notice : "",
        typeof version === "string" ? version : "",
      ),
    );
  }
  const envelope = body.envelope;
  if (envelope !== null && (status === 403 || status === 429)) {
    // The server's own message, as the REST clients' gate refusals keep it.
    const gated = gateError(
      envelope.details,
      envelope.code,
      REST_GATE_CODES,
      sanitizeServerDetail(body.detail) ?? `HTTP ${status}`,
      responseRetryAfter(headers, body),
    );
    if (gated !== null) {
      return gated;
    }
  }
  if (status === 403) {
    return keep(new KaguraPermissionError(message));
  }
  if (status === 404) {
    return keep(new KaguraNotFoundError(message));
  }
  if (status === 409) {
    return keep(new KaguraError(message));
  }
  return null;
}

/** `HTTP <status>: <detail>`, or `HTTP <status>` without one. */
function statusText(status: number, detail: string | null): string {
  return detail ? `HTTP ${status}: ${detail}` : `HTTP ${status}`;
}

/** Generic parsed-JSON result of an MCP tool call. */
export type ToolResult = Record<string, unknown>;

export type DeliveryMode = "always" | "on_recall" | "on_trigger";
/** Sort fields `getMemoryStats` accepts on server v0.34.0+ (#1046). */
export type MemoryStatsSortField =
  | "access_count"
  | "reference_count"
  | "importance"
  | "created_at"
  | "last_used_at";
export type SearchMode = "hybrid" | "semantic" | "keyword";
/** Query-intent router gate for a context's recall (`updateSearchConfig`). */
export type RoutingMode = "off" | "log_only" | "active";
export type SourceType = "file" | "url" | "vault" | "api" | "manual";

/** Agent lifecycle state — `updateAgent`'s fail-closed kill switch. */
export type AgentStatus = "active" | "suspended" | "retired";
/** Binding enforcement ramp: `enforce` denies, `shadow` only logs. */
export type AgentEnforcementMode = "shadow" | "enforce";
/**
 * Per-binding write gate: `"deny"` (server default) or `"direct"`.
 * `"staged"` is reserved for a later server phase.
 */
export type AgentWritePolicy = "deny" | "direct";

export interface KaguraClientOptions {
  /** Explicit Kagura API key. When omitted, the resolution chain runs. */
  apiKey?: string;
  /**
   * Explicit MCP URL. When omitted, derived from the credential source:
   * the default for an explicit `apiKey`, `KAGURA_MCP_URL` (else the
   * default) for `KAGURA_API_KEY`, the stored URL for an OAuth profile, and
   * the same file's `mcp_url` (else the default) for a `.kagura.json`
   * `api_key`. A `.kagura.json` `mcp_url` never goes with a credential
   * from another source.
   */
  mcpUrl?: string;
  /** Request timeout in milliseconds (default: 30000). */
  timeoutMs?: number;
  /** Named OAuth profile to load (overrides KAGURA_PROFILE and the file default). */
  profile?: string;
  /** Fetch implementation override (for tests; default: globalThis.fetch). */
  fetch?: typeof globalThis.fetch;
  /** Environment source override (for tests; default: process.env). */
  env?: Record<string, string | undefined>;
  /** Home directory override (for tests). */
  home?: string;
  /**
   * Where the client's advisory warnings go — the ones the Python SDK logs
   * on its `kagura_memory` logger: `checkServerVersion`'s below-minimum
   * notice and `listEdges`' cut-direction notice. Default `console.warn`;
   * pass `() => {}` to silence them, or a logger's method to route them.
   */
  warn?: (message: string) => void;
}

/** One item of `remember`'s {@link RememberOptions.observations}. */
export interface RememberObservation {
  /** Series name (1-64 characters), as {@link RecordMeasurementOptions.metric}. */
  metric: string;
  /** The observed value: a finite number. */
  value: number;
  /** Display unit, e.g. `"kg"` (1-32 characters). */
  unit?: string;
  /**
   * Observation time, as {@link RecordMeasurementOptions.measuredAt}. Omit
   * for the memory's creation time: observations without one are dated one
   * microsecond apart, so several values of one metric keep the order given.
   */
  measuredAt?: string | Date;
}

export interface RememberOptions {
  contextId: string;
  /** Memory summary (10-500 chars). */
  summary: string;
  content: string;
  /** Memory type; the server validates against its own vocabulary. */
  type?: string;
  /** Importance score (0.0-1.0). */
  importance?: number;
  /**
   * At most 50 tags, each at most 100 characters — the caps memory-cloud
   * v0.82.0+ enforces on a write (#1743), checked before any request on
   * every server.
   */
  tags?: string[];
  /** Origin URI (e.g. `file:///`, `https://`, `vault://`). */
  sourceUri?: string;
  /** Existing memory UUIDs to declare as `declared_link` edges from this memory. */
  linkedMemoryIds?: string[];
  /** Source URIs to resolve into linked memories (unresolved URIs are skipped server-side). */
  linkedSourceUris?: string[];
  /** Origin classification; pairs with sourceUri for downstream filters. */
  sourceType?: SourceType;
  /** Why the memory exists and how to use it (max 2000 chars). */
  contextSummary?: string;
  /**
   * Structured details JSON, stored as-is.
   *
   * A `location: {@link MemoryLocation}` here is what makes the memory
   * reachable from {@link recallNearby}. `lat`/`lon` must be JSON numbers —
   * argument coercion does not recurse into `details`, so string-typed
   * numerics are rejected server-side with HTTP 422.
   *
   * `tool_trigger` is a reserved key: a {@link ToolTrigger} here makes the
   * memory a tool guardrail, served by {@link loadGuardrails}. It is
   * validated on write, and only a context editor or above on a user
   * credential (not an agent one) may set it — otherwise the call throws
   * {@link KaguraError}. The same gate covers changing or deleting a
   * guardrail later. {@link forget} skips one silently rather than throwing
   * when the caller may otherwise write to the workspace; a workspace
   * viewer may not delete anything, and its `forget` throws
   * {@link KaguraPermissionError} instead.
   */
  details?: Record<string, unknown>;
  /** Open-ended context metadata JSON. */
  context?: Record<string, unknown>;
  /**
   * UUID of an existing memory this one replaces.
   *
   * Creates a supersede edge: the old memory is shadowed out of default
   * recall but stays restorable and reachable via
   * `recall({ includeSuperseded: true })` and {@link explore}. Prefer this
   * over {@link forget} + `remember`, which destroys the history.
   */
  supersedes?: string;
  /**
   * When the memory is surfaced. `"on_recall"` (default) leaves it to
   * probabilistic recall; `"always"` pins it so every loadPinned call
   * returns it. Only sent when it differs from the server default.
   */
  deliveryMode?: DeliveryMode;
  /**
   * Mark the memory as a tool guardrail (memory-cloud v0.74.0+): sent as
   * `details.tool_trigger`, merged with any other `details` keys. Same
   * contract and permissions as a `tool_trigger` in {@link details}; giving
   * it both ways throws before any request.
   */
  toolTrigger?: ToolTrigger | Record<string, unknown>;
  /**
   * When the fact held or the event happened — never the write time
   * (memory-cloud v0.127.0+, #2330). A string `YYYY-MM-DD` or an extended
   * ISO 8601 datetime (`YYYY-MM-DDTHH:MM:SS`, optional fractional seconds,
   * optional `Z` / `±HH:MM`; naive means UTC), sent as given; or a `Date`,
   * sent as its UTC instant `YYYY-MM-DDTHH:MM:SSZ` (fractional seconds
   * dropped, as the server drops them). The server stores it as
   * `details.observed_at` (a datetime in UTC); `recall`'s `observedAfter` /
   * `observedBefore` filter on it. Checked locally as the server checks it:
   * a basic form (`20240307`), a space separator, a time without seconds,
   * an impossible day or a `details.observed_at` that disagrees throws
   * before any request.
   */
  observedAt?: string | Date;
  /**
   * `true` stores each tag under the context's established spelling when
   * the two differ only by case, separators, a simple plural or (v0.110.0+)
   * hiragana / katakana or one word-final `ー`, and reports each mapping in
   * `lint` as `tag_normalized` (memory-cloud v0.93.0+, #1853). Only `true`
   * is sent.
   */
  tagsNormalize?: boolean;
  /**
   * The duplicate check (memory-cloud v0.93.0+, #1853). With `"check"` a
   * near-duplicate (similarity ≥ 0.85 to a live memory of the context)
   * writes nothing and the reply is `{ status: "duplicate_candidate",
   * candidate }` — returned, not thrown: store with `supersedes`, update the
   * existing memory, or repeat with `"off"`. `"off"` writes and opts this
   * memory out of supersede suggestions for good (#2024). A check that
   * could not run throws {@link KaguraError} with `code`
   * `"dedupe_unavailable"` (nothing written).
   */
  dedupe?: DedupeMode;
  /** `true` keeps `persistence.detail`, the lifecycle prose (memory-cloud v0.93.0+, #1851). Only `true` is sent. */
  verbose?: boolean;
  /**
   * Numbers stored with the memory, 1-50 (memory-cloud v0.225.0+,
   * memory-cloud#3345): all of it is written, or nothing. They join the
   * measurement lane ({@link KaguraClient.listMeasurements},
   * {@link KaguraClient.recallSeries}) and are readable only while the
   * memory is: forgetting it hides them, restoring it brings them back.
   * Needs {@link idempotencyKey}. Each metric, value and unit is checked
   * before any request, as {@link KaguraClient.recordMeasurement} checks
   * its own. Not for a memory of type `conversation` (the server refuses it). A
   * server before v0.82.0 stores the memory **without** them.
   */
  observations?: readonly RememberObservation[];
  /**
   * Makes a retry of a write with {@link observations} safe (memory-cloud
   * v0.225.0+, memory-cloud#3345): 1-128 characters of `A-Z a-z 0-9 . _ : -`,
   * your own, one per write. The same key with the same request returns the
   * first call's ids with `replayed: true` and writes nothing; with another
   * request (another observation order included) it throws
   * {@link KaguraError} with `code` `"idempotency_key_reused"` and writes
   * nothing. The first write answers `replayed: false` (v0.226.0+; no such
   * key before). The key is yours in this context and holds while the memory
   * exists, in the trash included; a context merge does not copy it. The
   * server refuses it without `observations`.
   */
  idempotencyKey?: string;
}

export interface RecallOptions {
  /** Context ID for single-context search. */
  contextId?: string;
  query: string;
  /** Number of results (default 5). */
  k?: number;
  /**
   * AI reranking, tri-state since server v0.69.0. Omit it to follow the
   * context's search config (set via {@link KaguraClient.updateSearchConfig});
   * `true` requests reranking, which applies only when the context enables
   * it and the workspace plan and deployment allow it; `false` skips it for
   * this call. With `contextIds`, the first listed context's config decides.
   * Servers before v0.69.0 rerank only on `true`.
   */
  useRerank?: boolean;
  /**
   * Optional filters, sent in wire form; keys AND together:
   *
   * - `type`, `scope`: exact match.
   * - `tags`: matches any listed tag; `tags_match: "all"` requires every
   *   one. `tags_normalize: true` (server v0.65.0+) also matches spellings
   *   that differ only in case, hyphen/underscore/space or a simple plural.
   * - `importance`: `{ gte | lte | gt | lt: 0.0-1.0 }`.
   * - `created_after` / `created_before` / `updated_after` /
   *   `updated_before`: ISO 8601.
   * - `observed_after` (inclusive) / `observed_before` (exclusive): when
   *   the fact held (server v0.127.0+); see {@link RecallOptions.observedAfter}.
   * - `event_after` (inclusive) / `event_before` (exclusive): the days the
   *   memory's event covers (server v0.152.0+); see
   *   {@link RecallOptions.eventAfter}.
   * - `source_uri_prefix` (e.g. `"vault://my-vault/"`) and `source_type`.
   * - `trust_tier: "trusted"` excludes external/connector-ingested
   *   memories.
   * - `near: { lat, lon, radius_m? }` and `within: { polygon: [{ lat, lon },
   *   ...] }` (server v0.54.0+) keep memories whose `details.location`
   *   falls inside; memories with no location never match.
   *
   * `source_ref` (server v0.225.0+) filters lists only: `recall` refuses it
   * with `validation_error`. Use {@link KaguraClient.listMatching}.
   *
   * When a tag filter matches nothing, the response can carry
   * `tag_suggestions` (server v0.65.0+): stored tags close to each
   * requested one, as `{ [requestedTag]: ["stored-tag (count)", ...] }`.
   * The filter itself is never widened.
   */
  filters?: Record<string, unknown>;
  searchMode?: SearchMode;
  /**
   * Weight of the semantic half of a hybrid search, for this call only
   * (memory-cloud v0.200.0+, memory-cloud#3149). Give it together with
   * {@link RecallOptions.bm25Weight}: both or neither, each a number from 0
   * to 1, the two summing to 1 (within 1e-6), and `searchMode` omitted or
   * `"hybrid"`; anything else throws before any request. Sent as
   * `semantic_weight` only when set.
   *
   * With the weights the server fuses the two halves by weighted fusion
   * with these weights, whatever fusion the context's search config or the
   * deployment sets, and keeps a context's active query router on the
   * hybrid lane; the context's config is read, never written (so a
   * sync-managed context takes them too). Rerank, when on, still runs after
   * the fusion. The reply then carries `hybrid_weights`
   * ({@link RecallHybridWeights}). A server from v0.82.0 that predates the
   * option refuses it (`KaguraError`, `invalid_argument`); an older one
   * ignores it.
   */
  semanticWeight?: number;
  /**
   * Weight of the keyword (BM25) half of a hybrid search, for this call
   * only; see {@link RecallOptions.semanticWeight}. Sent as `bm25_weight`
   * only when set.
   */
  bm25Weight?: number;
  /** Search across multiple contexts (2-20 IDs); contextId not required then. */
  contextIds?: string[];
  /**
   * Ask for up to 3 graph discovery hints under `explore_hints` — seeds
   * for a follow-up {@link KaguraClient.explore} call.
   *
   * Since server v0.135.0 the server makes them only when the MCP URL
   * lists the `explore` tool, which the bare URL (the core tool profile)
   * does not: add `?add_tools=explore` or `?profile=full` to `mcpUrl` (or
   * `explore` to a `tools=` / `add_tools=` list it already has). On any
   * other URL the call still succeeds and returns `explore_hints_omitted`
   * — a sentence naming that opt-in — in place of `explore_hints`.
   * `explore()` itself is unaffected.
   */
  includeExploreHints?: boolean;
  /**
   * Include memories shadowed by a supersedes edge (default false).
   *
   * Superseded versions are demoted out of results by default; `true`
   * returns them annotated with `superseded_by`, which is what makes the
   * history {@link RememberOptions.supersedes} preserves actually
   * readable — audit and "previous versions of this fact" views. It also
   * turns off `folded`: every version comes back as its own row.
   *
   * Omitted and `false` stay off the wire, except that `false` is sent with
   * {@link RecallOptions.order} set, since `order: "date"` includes
   * superseded rows unless told not to.
   */
  includeSuperseded?: boolean;
  /**
   * Result detail, `"compact"`, `"minimal"` or `"full"` (server v0.108.0+;
   * `"minimal"` v0.202.0+). Omit it to get the deployment default — compact
   * unless `MCP_RECALL_DEFAULT_VERBOSITY` says otherwise.
   *
   * A compact hit is `memory_id`, the first 160 characters of `summary`
   * (`summary_cut: true` when it was shortened), `type`, `importance`,
   * `score`, `created_at`, `updated_at` and the content keys
   * (see {@link RecallOptions.full}). `"full"` adds `context_summary`,
   * `scope`, `tags`, `version` (v0.113.0+) and the uncut `summary`; code
   * that reads those from a hit needs it. `"minimal"` (memory-cloud#3155),
   * the smallest reply, for a small `maxChars`: compact rows without
   * `score`, `importance`, `created_at` and `updated_at`, `confidence` as
   * its `level` only, no `context_*` fields, `related_tags` or `hint`, and
   * `user_facts` rows without content. A server before v0.202.0 refuses it
   * (`KaguraError`, `validation_error`). See {@link RecallResult}.
   */
  verbosity?: RecallVerbosity;
  /**
   * How many of the top results carry `content`, 0-100 (server v0.114.0+).
   * Each carries up to 1,500 characters; a longer one adds
   * `content_truncated: true` and `content_next_offset`
   * ({@link KaguraClient.reference} returns the whole memory). `0`
   * returns summaries only.
   *
   * Omit it to get the deployment default (`MCP_RECALL_DEFAULT_FULL`, 3
   * unless set) — a defaulted `full` puts content on trusted,
   * non-connector rows only, while an explicit value makes every row
   * eligible. Never more than `k`; lowered to fit `maxChars`.
   */
  full?: number;
  /**
   * Response budget in characters, not tokens: 2,000-100,000 (server
   * default 20,000; v0.82.0+; under 10,000 v0.202.0+, where an older server
   * answers `validation_error`). `verbosity: "full"` needs 10,000 or more:
   * under it this throws before any request; with `verbosity` omitted the
   * server refuses when its own default is full. First, `user_facts` rows
   * past the second are held to a quarter of the budget (v0.212.0+: they
   * lose their content, then are dropped, `user_facts_truncated: true`).
   * Over budget the server then leaves `topic_bundles` out whole
   * (v0.213.0+), then takes `content` off the lowest-ranked rows
   * (`full_applied` then counts the rows that kept it), then
   * `context_summary` off every row (`context_summary_omitted: true`), then
   * drops the lowest-ranked rows (`truncated: true`; `count` is the rows
   * returned); from v0.202.0, when not one row fits, `related_tags`,
   * `hint`, `explore_hints` and `user_facts` go first, and the top row is always kept.
   */
  maxChars?: number;
  /**
   * Keep memories whose fact held at or after this time (inclusive):
   * `details.observed_at`, set with `remember`'s `observedAt` (server
   * v0.127.0+, #2330). An ISO 8601 date or datetime; a date means the start
   * of that UTC day, and a memory without `observed_at` never matches. Sent
   * as `filters.observed_after`, the same as putting that key in
   * {@link RecallOptions.filters}; giving both throws before any request.
   * A server before v0.127.0 ignores the key and does not filter.
   */
  observedAfter?: string;
  /**
   * Keep memories whose fact held before this time (exclusive), as
   * {@link RecallOptions.observedAfter} does; sent as
   * `filters.observed_before`.
   */
  observedBefore?: string;
  /**
   * Keep memories whose event falls at or after this day (inclusive): a
   * memory carries the date of the event it describes as
   * `details.event_start` / `details.event_end`, which the server resolves
   * from `details.event_phrase` (memory-cloud v0.152.0+, #2722 / #2724;
   * Japanese phrases such as `来週末` from v0.208.0, #3213). An
   * ISO 8601 date or datetime; a datetime counts as its UTC day. A memory
   * matches when its event range overlaps the window, and a memory without
   * an event date never matches. Sent as `filters.event_after`, the same as
   * putting that key in {@link RecallOptions.filters}; giving both throws
   * before any request. A server before v0.152.0 does not know the key and
   * does not filter. On a deployment upgraded from an earlier version the
   * event indexes exist only from v0.152.1.
   */
  eventAfter?: string;
  /**
   * Keep memories whose event starts before this day (exclusive), as
   * {@link RecallOptions.eventAfter} does; a datetime past midnight counts
   * as the day after it. Sent as `filters.event_before`.
   */
  eventBefore?: string;
  /**
   * `"relevance"` or `"date"` (memory-cloud v0.182.0+, #3004). Omit it for
   * the relevance-ranked reply served before; it is sent only when set.
   *
   * `"date"` runs the same search (query, filters, `k`, `searchMode`,
   * rerank, `contextIds`) and returns the results oldest first — for how
   * something changed over time. Each row then carries `date`
   * (`YYYY-MM-DD`, UTC) and `date_source` (`"event"` / `"observed"` /
   * `"created"`, see {@link RecallDateSource}), the reply carries
   * `order: "date"`, ties keep relevance order, and superseded rows are
   * included (labelled `superseded_by`, nothing folded) unless
   * `includeSuperseded: false`. `confidence`, `full` and `maxChars` still
   * follow relevance rank. A server from v0.82.0 that predates it refuses
   * it (`KaguraError`, `invalid_argument`); an older one ignores it.
   */
  order?: RecallOrder;
}

export interface UpdateMemoryOptions {
  contextId: string;
  /** UUID of memory to update in-place (provide exactly one of memoryId/externalId). */
  memoryId?: string;
  /** External resource ID for upsert lookup. */
  externalId?: string;
  summary?: string;
  content?: string;
  type?: string;
  importance?: number;
  /**
   * Replaces the list; `[]` clears it. At most 50 tags, each at most 100
   * characters, as for {@link RememberOptions.tags}. To change only some
   * tags, use {@link addTags} / {@link removeTags}.
   */
  tags?: string[];
  contextSummary?: string;
  /**
   * Structured details JSON. **Replaces `details` wholesale** — the server
   * does not deep-merge. Round-trip any keys you want to keep (notably
   * `location`, see {@link MemoryLocation}) or they are silently dropped,
   * or change only some keys with {@link detailsPatch} (memory-cloud
   * v0.140.0+), which the CLI's `update-memory --merge-details` sends.
   *
   * That includes `tool_trigger` ({@link ToolTrigger}): leaving it out of
   * `updateMemory({ details })` turns the memory's guardrail off. The key
   * is reserved and validated on write, and any update to a guardrail
   * memory — not only one that names the key — needs context editor or
   * above on a user credential; see {@link RememberOptions.details}.
   *
   * Omitted from the request when `undefined`; pass `{}` to clear.
   */
  details?: Record<string, unknown>;
  /** `"always"` pins, `"on_recall"` unpins; omit to leave unchanged. */
  deliveryMode?: DeliveryMode;
  /**
   * Reject this memory's current `supersede_candidate` (server v0.65.0+)
   * — for two memories that are deliberately separate, so the suggestion
   * stops resurfacing on recall and reference. Nothing is deleted or
   * shadowed. To accept a candidate instead, pass
   * {@link acceptSupersedeCandidate}.
   *
   * In-place mode only: requires `memoryId`. Only `true` is sent.
   */
  dismissSupersedeCandidate?: boolean;
  /**
   * Mark (or re-mark) the memory as a tool guardrail, as
   * {@link RememberOptions.toolTrigger} does. It is merged into
   * {@link detailsPatch} when that is given, which keeps the other stored
   * keys; otherwise into {@link details}, and because `details` replaces
   * the stored object, passing only `toolTrigger` sends `details: {
   * tool_trigger }` and drops every other key. Giving the trigger both
   * ways throws before any request.
   */
  toolTrigger?: ToolTrigger | Record<string, unknown>;
  /**
   * When the fact held (memory-cloud v0.127.0+, #2330), in
   * {@link RememberOptions.observedAt}'s forms. Without `details` it
   * changes only `details.observed_at` of the stored details (a details
   * edit, so the version moves); with `details` or `detailsPatch` their
   * own `observed_at`, if they carry one, must equal it. Clear it by
   * resending `details` without the key or with `detailsPatch: {
   * observed_at: null }`.
   */
  observedAt?: string | Date;
  /**
   * Tags to append to the stored list, each once, in order, after
   * {@link removeTags} is applied (memory-cloud v0.140.0+, #2585). The 50 ×
   * 100-character caps of `tags` apply here, and the server applies the
   * count cap again to the resulting list. In-place mode only, never with
   * `tags`.
   */
  addTags?: string[];
  /**
   * Tags to remove from the stored list; one that is not there is ignored
   * (v0.140.0+, #2585). Not capped: a stored tag longer than today's limit
   * can still be removed. In-place mode only, never with `tags`.
   */
  removeTags?: string[];
  /**
   * A shallow merge into the stored details (v0.140.0+, #2585): each key
   * replaces the stored key, and a `null` value **deletes** it. Stored keys
   * the patch does not name are kept, so `location` and `tool_trigger`
   * survive a status flip. The reserved keys keep their validation. In-place
   * mode only, never with `details`.
   */
  detailsPatch?: Record<string, unknown>;
  /**
   * Apply the edit only while the memory is still at this version, an
   * integer ≥ 1 — the `version` that {@link KaguraClient.reference},
   * `remember` and `updateMemory` return (memory-cloud v0.113.0+, #2043).
   * Otherwise nothing is written and {@link KaguraVersionConflictError} is
   * thrown, its `currentVersion` the version to resend with after reading
   * the memory again. Omit for last writer wins. In-place mode only.
   */
  expectedVersion?: number;
  /**
   * Accept this memory's current `supersede_candidate`: write the declared
   * `supersedes` edge from this memory to the candidate, which then leaves
   * default recall, and clear the suggestion (memory-cloud v0.126.0+,
   * #2308). The reply names the shadowed memory as
   * `superseded_memory_id`. A graph action only: it needs `memoryId`, takes
   * no field edit in the same call (`toolTrigger` and `observedAt`
   * included) and leaves `version` alone; `expectedVersion` may guard it.
   * Both memories must be the caller's own. A different declared edge
   * already linking the pair throws {@link KaguraError} with `code`
   * `"edge_exists"` and `details.existing_edge`; nothing is written. Check
   * `supersede_candidate.acceptance` first, on `reference` (v0.137.0+) or
   * the `recall` row (v0.142.0+, #2508): it says whether the accept would
   * be refused, and from v0.142.0 (#2614) reports the guardrail gate a
   * memory carrying `details.tool_trigger` runs first (context editor or
   * above, a user credential) as `not_writable`. A candidate written after
   * this memory is refused (`newer_candidate`); `createEdge` /
   * `updateEdge` apply no direction check. From v0.207.0 (#3210) a
   * candidate already replaced is refused too (`target_superseded`;
   * `supersede_candidate.target_superseded_by` / `already_current` show it
   * beforehand), and `supersede_target_busy` is a retryable refusal. Only
   * `true` is sent.
   */
  acceptSupersedeCandidate?: boolean;
  /** `true` keeps `persistence.detail` (memory-cloud v0.93.0+, #1851). Only `true` is sent. */
  verbose?: boolean;
}

/** {@link KaguraClient.reference}'s options; every one but the ids is sent only when set. */
export interface ReferenceOptions {
  contextId: string;
  memoryId: string;
  /**
   * Read an earlier version of the memory, an integer ≥ 1 from its revision
   * log (memory-cloud v0.113.0+, #2043). The reply then carries
   * `historical: true`, `current_version` and, when the log could not
   * rebuild some fields, `unavailable_fields`; the links and
   * `supersede_candidate`, which describe the memory now, are left out. A
   * version the memory never had throws {@link KaguraError} with `code`
   * `"validation_error"` and `details.current_version`.
   */
  version?: number;
  /**
   * Continue `content` from this character, an integer ≥ 0 — the
   * `content_next_offset` of a cut `recall` row or of the previous reply
   * (memory-cloud v0.78.0+, #1685). With an offset the server returns that
   * one field only, unless `fields` names more. An offset past the end
   * throws {@link KaguraError} with `code` `"invalid_argument"`.
   */
  contentOffset?: number;
  /**
   * Page `details` as its compact JSON text (`details_json`) from this
   * character: `0`, then each reply's `details_next_offset` (v0.78.0+).
   */
  detailsOffset?: number;
  /** As {@link detailsOffset}, for `context` (`context_json`). */
  contextOffset?: number;
  /**
   * The heavy fields to return (v0.78.0+): any of `"content"`,
   * `"details"`, `"context"`, `"links"`; the other fields always come
   * back. Default all four, or with an offset only that one field. An
   * offset's own field must be listed.
   */
  fields?: ReferenceField[];
  /** Reply budget in characters, not tokens: 10,000-100,000 (server default 20,000; v0.78.0+). */
  maxChars?: number;
}

export interface ListContextsOptions {
  /**
   * Only contexts whose name or display name contains this text
   * (case-insensitive, max 100 chars). Sent trimmed, as the server reads
   * it (Python's `str.strip()`), and not at all when blank.
   *
   * Server v0.73.0+. Older servers ignore it without an error and return
   * every context, so do not rely on it to narrow the list there.
   */
  nameContains?: string;
  /**
   * Add each context's `summary`, capped at 300 characters (server
   * v0.73.0+; older servers ignore it but always send the full `summary`).
   */
  includeSummary?: boolean;
  /**
   * Add the full `summary` and `embedding_model`. Large on a big
   * workspace, so pair it with `nameContains`. Wins over `includeSummary`.
   * Server v0.73.0+; older servers ignore it but always send both fields.
   */
  includeDetails?: boolean;
  /** Add `memory_count` per context. Works on every supported server. */
  includeStats?: boolean;
  /**
   * The `next_cursor` of the previous page, with the same `nameContains`
   * (the cursor counts rows of the filtered list). Sent only when set
   * (memory-cloud v0.82.0+; an older server sends every context in one
   * reply and no cursor).
   */
  cursor?: string;
  /**
   * Contexts per page, 1-200 (the server's default is 100). With
   * `includeDetails` and no non-blank `nameContains` the server allows at
   * most 20 (and defaults to 20), and refuses a larger page with
   * `validation_error` rather than clamping it, so that throws here. A
   * page can hold fewer: it also stops at 20,000 characters. Checked
   * before any request and sent only when set.
   *
   * Memory-cloud v0.82.0+ (#1743); an older server ignores it and returns
   * every context. There is no `maxChars` here: no server release declares
   * one on `list_contexts`, and from v0.82.0 an undeclared argument is
   * refused with `invalid_argument`.
   */
  limit?: number;
  /**
   * List another workspace the account is a member of (an `id` from
   * {@link KaguraClient.listWorkspaces}) instead of the connection's, under
   * the account's role there; a `context_id` from it works in the other
   * tools. Sent as `workspace_id` only when set, as given (the server takes
   * a UUID and refuses anything else with `invalid_argument`). A blank value
   * (`""` or whitespace only) throws before any request: the server reads
   * `""` as no argument and would list the connection's workspace instead.
   * Memory-cloud v0.177.0+ (#2972). A server from v0.82.0 to v0.176.x
   * refuses it as an unknown argument (`invalid_argument`); one before
   * v0.82.0 ignores it and lists the connection's workspace.
   */
  workspaceId?: string;
}

export interface CreateContextOptions {
  /** Context name (lowercase alphanumeric + hyphen/underscore). */
  name: string;
  displayName?: string;
  description?: string;
  /** LLM-oriented summary (200-500 chars). */
  summary?: string;
  /** LLM-oriented memory usage guidelines. */
  usageGuide?: string;
  /**
   * @deprecated The server's `create_context` does not read `resource_id`
   * (memory-cloud through v0.76.0), so this was silently dropped; it is no
   * longer sent (#47). Set it afterwards with
   * `updateContext({ contextId, resourceId })` (owner only), or use
   * {@link KaguraClient.setupResource} for a resource context.
   */
  resourceId?: string;
  /**
   * Privacy flag (default: true). A shared (`false`) context needs the
   * `shared_contexts` feature; from server v0.75.0 a plan without it
   * throws {@link KaguraFeatureNotAvailableError} (older servers: a generic
   * `validation_error`).
   */
  isPrivate?: boolean;
  /**
   * Embedding model; see listEmbeddingModels(). No API call changes it
   * after creation. On server v0.66.0+ a deployment operator can migrate a
   * context to another model.
   */
  embeddingModel?: string;
}

export interface UpdateContextOptions {
  contextId: string;
  displayName?: string;
  description?: string;
  summary?: string;
  usageGuide?: string;
  resourceId?: string;
  /**
   * Public visibility (required for resource tokens). Making a context
   * public is plan-gated on the `public_contexts` feature (server
   * v0.68.0+): `true` on a plan without it throws {@link KaguraFeatureNotAvailableError}.
   */
  isPublic?: boolean;
  /** Locked contexts cannot be deleted. */
  isLocked?: boolean;
  /**
   * `false` turns the context's stored conversation turns off (memory-cloud
   * v0.193.0+, #3091), sent as `store_turns` only when set; it deletes
   * nothing. From v0.195.0 (#3104) the creator of the private context may
   * turn it off with a user credential whatever their workspace role, and
   * while the workspace is over its capacity; otherwise the context owner
   * or a workspace owner/admin (an agent credential is refused,
   * `permission_denied`). A server before v0.193.0 (from v0.82.0) refuses
   * the argument with `invalid_argument`.
   *
   * Only `false`: from memory-cloud v0.195.0 only a person in the web UI
   * turns the setting on, after reading its notice, and the server refuses
   * `store_turns=true` over MCP (`permission_denied`). `true` throws before
   * any request (SDK 0.25.0 removed the turn-on and `storeTurnsAck`; a
   * `storeTurnsAck` from untyped code is ignored, never sent).
   */
  storeTurns?: false;
}

/**
 * The options of {@link KaguraClient.setStoreTurns}: at least one of
 * `enabled` and `turnRetentionDays`.
 */
export interface SetStoreTurnsOptions {
  contextId: string;
  /**
   * `false` turns the setting off; it deletes nothing. Only `false`: from
   * memory-cloud v0.195.0 (#3104) an API key or an OAuth access token
   * cannot turn it on (`403`, a person does it in the web UI), and `true`
   * throws before any request (SDK 0.25.0 removed the turn-on and `ack`;
   * an `ack` from untyped code is ignored, never sent).
   */
  enabled?: false;
  /**
   * The context's retention period for stored turns, a whole number of
   * days from 1 to 365; `null` resets it to the deployment's default, and
   * `undefined` (or leaving it out) does not send it. Set over REST (here)
   * or in the web UI; no MCP tool sets it.
   */
  turnRetentionDays?: number | null;
}

export interface SetupResourceOptions {
  resourceId: string;
  /**
   * Context name (defaults to `resourceId`). The server requires one; a
   * resource id always passes its context-name rule, up to the 100-character
   * name limit.
   */
  name?: string;
  /**
   * @deprecated The server's `setup_resource` has no summary (memory-cloud
   * through v0.76.0), so this was silently dropped; it is no longer sent
   * (#47). Set it afterwards with
   * `updateContext({ contextId, summary })` on the returned `context_id`
   * (owner only).
   */
  summary?: string;
  /** Token description. */
  description?: string;
  /** Token quota (1-10000, default 1000). */
  quotaEventsPerHour?: number;
}

export interface ListTagsOptions {
  contextId: string;
  /** Maximum tags to return (1-500, default 50). */
  limit?: number;
  /** Minimum memory count per tag (1-10000, default 1). */
  minCount?: number;
  /** Sort order (default "count"). */
  sort?: "count" | "recent" | "alpha";
  /** Case-insensitive prefix filter (max 200 chars). */
  prefix?: string;
  /**
   * Multi-tag AND drill-down: restrict the vocabulary to memories whose
   * tags contain **all** of these values (`tags @> with_tags`), and exclude
   * these values from the returned tags.
   *
   * Combine with `prefix` for server-side faceted browsing — one call per
   * drill-down level, no local index.
   *
   * Values are trimmed and blank ones dropped, as the server does; at most
   * 50 remain, each at most 200 characters, or the call throws before any
   * request. An empty result is a no-op filter and is not sent.
   *
   * A non-empty drill-down is sent to the REST route
   * `GET /api/v1/contexts/{id}/tags`, which has had it since server
   * v0.17.2, on every server: the MCP `list_tags` tool has `with_tags` only
   * from server v0.77.0 (memory-cloud#1669), and an older one silently
   * returns the unfiltered vocabulary (#47). The drill-down can move to MCP
   * once `MIN_SERVER_VERSION` is 0.77.0 or later. The response has the same
   * shape either way. Its `context_name` is the one the REST route
   * sends from server v0.77.0, which the client keeps. From an older
   * server, or when the name is empty or null, the client looks it up once
   * per context with a one-tag `list_tags` call and keeps it; a plain
   * `listTags` call fills the same cache.
   */
  withTags?: string[];
}

export interface ListMemoriesOptions {
  /** Context UUID; omit for the caller's cross-context view. */
  contextId?: string;
  /** Case-insensitive substring filter on summaries (whitespace-only → no filter). */
  q?: string;
  scope?: "working" | "persistent";
  type?: string;
  /** Maximum results (1-500, default 50). */
  limit?: number;
  offset?: number;
  /** Time-window overlap lower bound (naive ISO) for type="time" memories. */
  triggerFrom?: string;
  /** Time-window overlap upper bound (naive ISO). */
  triggerUntil?: string;
  /** "created_at" (default, newest-first) or "trigger_from" (soonest first). */
  orderBy?: "created_at" | "trigger_from";
  /**
   * WHERE-axis bounding box: lower latitude bound in degrees (-90..90).
   *
   * The four bounds may be given in any combination, one-sided included,
   * and **any** of them keeps only memories with a complete
   * `details.location`. Server v0.54.0+ (memory-cloud #1334); an older
   * server ignores them and returns an unfiltered page.
   */
  latMin?: number;
  /** Upper latitude bound (-90..90); see {@link latMin}. */
  latMax?: number;
  /**
   * Lower longitude bound (-180..180). `lonMin > lonMax` selects the box
   * that crosses the antimeridian (`lon >= lonMin OR lon <= lonMax`)
   * rather than an empty one.
   */
  lonMin?: number;
  /** Upper longitude bound (-180..180); see {@link lonMin}. */
  lonMax?: number;
  /**
   * `true` also lists stored conversation turns (memory-cloud v0.193.0+,
   * #3091), which the list leaves out by default (a `type: "conversation"`
   * filter lists them too). Sent as the `include_turns` query parameter
   * only when set; an older server ignores it.
   */
  includeTurns?: boolean;
  /**
   * Only memories created by one client registration: a row's `source_ref`,
   * or `"unknown"` for those with none recorded (memory-cloud v0.225.0+,
   * memory-cloud#3346); any other value is refused (HTTP 422). Sent as the
   * `source_ref` query parameter only when set. An older server ignores it
   * and returns an unfiltered page: rows without a `source_ref` key say so.
   */
  sourceRef?: string;
  /**
   * Only memories created at or after this time (inclusive): ISO 8601, a
   * date (midnight UTC) or a datetime (naive is UTC), or a `Date`, sent as
   * its instant. Sent as the `created_after` query parameter only when set.
   *
   * This and the five bounds below need memory-cloud v0.231.0+
   * (memory-cloud#3376). An older server ignores them and returns an
   * **unfiltered** page: rows without a `tags` key say so. A string goes as
   * given; one the server does not read, a blank one included, is HTTP 422
   * (`KaguraConnectionError`, `code` `"VAL-001"`, `details.field` the
   * parameter). `total` and `has_more` count the filtered set.
   */
  createdAfter?: string | Date;
  /** Only memories created before this time (exclusive); see {@link createdAfter}. */
  createdBefore?: string | Date;
  /**
   * Only memories whose `observed_at` is at or after this bound
   * (inclusive); a date is the start of that UTC day. A memory without
   * `observed_at` never matches. Forms, floor and older servers as
   * {@link createdAfter}.
   */
  observedAfter?: string | Date;
  /** Only memories whose `observed_at` is before this bound (exclusive); see {@link observedAfter}. */
  observedBefore?: string | Date;
  /**
   * Only memories whose event ends on or after this day (inclusive). With
   * {@link eventBefore}: the memories whose `event_start` to `event_end`
   * overlaps the window. A datetime is read as its UTC day, and a memory
   * without event dates never matches. Forms, floor and older servers as
   * {@link createdAfter}.
   */
  eventAfter?: string | Date;
  /**
   * Only memories whose event starts before this day (exclusive; a datetime
   * past midnight UTC includes its own day); see {@link eventAfter}.
   */
  eventBefore?: string | Date;
}

export interface RegisterAgentOptions {
  /** Workspace-unique agent name (max 255 chars). */
  name: string;
  /** Free-text description (max 10000 chars). */
  description?: string;
  /** Framework tag, e.g. `"claude-code"`, `"langgraph"` (max 100 chars). */
  framework?: string;
  /** Deployment environment, e.g. `"production"` (max 100 chars). */
  environment?: string;
  /** Agent build/prompt version (max 100 chars). */
  version?: string;
}

export interface UpdateAgentOptions {
  agentId: string;
  /** New workspace-unique name (max 255 chars). */
  name?: string;
  /** New description (max 10000 chars). */
  description?: string;
  /** New framework tag (max 100 chars). */
  framework?: string;
  /** New environment (max 100 chars). */
  environment?: string;
  /** New version (max 100 chars). */
  version?: string;
  /**
   * Lifecycle state — the fail-closed kill switch: `"suspended"` /
   * `"retired"` agents get every key bound to them rejected at verify
   * time.
   */
  status?: AgentStatus;
  /**
   * Binding enforcement ramp. Setting `"enforce"` → `"shadow"` is an
   * audited privilege-widening event (bindings stop being enforced and
   * are only logged).
   */
  enforcementMode?: AgentEnforcementMode;
}

/**
 * The subtractive scope trio shared by {@link BindAgentContextOptions}
 * and {@link UpdateAgentBindingOptions} — the ONE type to extend with the
 * per-memory `allowed_memory_types` / `allowed_source_types` filters.
 * Server v0.51.0 (memory-cloud #1299) enforces them and
 * {@link AgentBinding} reads them back, but no option sets them yet; pass
 * them through `callRawTool` until one does (adding it is non-breaking).
 */
export interface AgentBindingScopeOptions {
  /** Whether the agent may read this context (server default: true). */
  canRead?: boolean;
  /** Write gate (server default: `"deny"`). */
  writePolicy?: AgentWritePolicy;
  /** Mark as the agent's bootstrap default binding (max one per agent). */
  isDefault?: boolean;
}

export interface BindAgentContextOptions extends AgentBindingScopeOptions {
  agentId: string;
  /** Context to bind (must belong to the agent's workspace). */
  contextId: string;
}

export interface UpdateAgentBindingOptions extends AgentBindingScopeOptions {
  agentId: string;
  /** Binding UUID from {@link KaguraClient.listAgentBindings}. */
  bindingId: string;
}

export interface UpdateSearchConfigOptions {
  contextId: string;
  /** Semantic search weight (0.0-1.0); weights must sum to 1.0 (±0.01). */
  semanticWeight?: number;
  /** BM25 keyword search weight (0.0-1.0). */
  bm25Weight?: number;
  /** Candidate fetch multiplier (1-10). */
  fetchFactor?: number;
  /** Enable AI reranking; a `recall` that omits `useRerank` follows it (server v0.69.0+). */
  useRerank?: boolean;
  /**
   * `"voyage"`, `"cohere"`, or `"self_hosted"` (a local OpenAI-compatible
   * backend such as Ollama or vLLM; needs no API key).
   */
  rerankerProvider?: string;
  rerankerModel?: string;
  /**
   * Bounded adoption + feedback re-rank: memories that get referenced and
   * marked helpful gain a small standing boost. New contexts start enabled.
   */
  reinforceEnabled?: boolean;
  /** Bound on the reinforce adjustment (0.0-0.5, server default 0.15). */
  reinforceMaxBoost?: number;
  /**
   * Count only host-arbitrated feedback, so an untrusted agent's own
   * `feedback({ helpful: true })` cannot boost its ranking.
   */
  reinforceRequireHostArbitration?: boolean;
  /**
   * `"off"` (server default); `"log_only"` records the routing decision
   * with no ranking change; `"active"` routes a `recall` that omits
   * `searchMode`. An explicit `searchMode` always wins.
   */
  routingMode?: RoutingMode;
  /**
   * Embed long `content` (1,500+ characters) as chunk vectors, so dense
   * retrieval sees the body, not only the summary (memory-cloud v0.110.0+,
   * #2015). **On, memory content — not only summaries — is sent to the
   * embedding and rerank providers.** Turning it on queues the context's
   * existing long memories for chunking (v0.112.0+), turning it off
   * deletes the chunks, and sending the stored value is a no-op. Needs the
   * context owner or a workspace owner/admin. Refused on a LanceDB
   * deployment (`invalid_search_config`, v0.112.0+) and, where the
   * deployment gates it by plan (v0.113.0+), without the plan's
   * `content_chunks` feature ({@link KaguraFeatureNotAvailableError}) or
   * past its cap ({@link KaguraQuotaError}, `quotaType`
   * `content_chunk_contexts`). Sent when set — `false` turns it off.
   */
  contentChunksEnabled?: boolean;
  /**
   * How a hybrid recall over this context fuses its semantic and keyword
   * legs (memory-cloud v0.178.0+, #2980): `"auto"` (the default) is
   * `"weighted"` when the context's weights are not 0.6 / 0.4, else the
   * deployment's `HYBRID_FUSION`; `"rrf"` (reciprocal rank fusion, the
   * weights unused) suits conversation and work history; `"weighted"` (the
   * weighted blend) with a higher `semanticWeight` suits documents and
   * manuals. A recall over several contexts follows the first one's. Sent
   * only when set, as given: the value is not checked locally, and the
   * server refuses one it does not know with `invalid_search_config`. A
   * server from v0.82.0 to v0.177.x has no such argument and refuses the
   * call with `invalid_argument` (`unknown_arguments` in the envelope),
   * changing nothing; one before v0.82.0 ignores it, answers success and
   * stores no fusion. `config.fusion_effective` says what recall now uses.
   */
  fusion?: string;
  /**
   * The user facts lane (memory-cloud v0.184.0+, #3014; off by default):
   * with it on, a recall of this context also runs one fixed search over
   * its memories about the user (health and physical limits,
   * circumstances, constraints, needs) and returns a few (two unless the
   * context sets a row cap, memory-cloud v0.212.0+) not already in
   * `results` under {@link RecallResponse.user_facts}: rows typed `fact`
   * (whoever wrote them) and, where the deployment marks memories about
   * the user (memory-cloud v0.189.0+), the caller's own rows of any type
   * (written by the caller or an account linked to it, never another
   * member's). Skipped when the recall filters by
   * `type`, uses `order: "date"` or `contextIds`. It takes the role of the
   * other search settings (context editor or above), except while the
   * deployment marks memories about the user: then only the context owner
   * or a workspace owner/admin may change it ({@link KaguraPermissionError}
   * with `requiredRole` `"owner"` for an editor), and sending the stored
   * value is a no-op. Sent only when set — `false` turns it off; a server
   * from v0.82.0 that predates it refuses it with `invalid_argument`.
   *
   * There is no option for the lane's row and character caps or for the
   * experimental Sleep jobs: the MCP tool takes none (they are set in the
   * web UI or over REST).
   */
  userFactsLane?: boolean;
  /**
   * The user-fact mark of this context (memory-cloud v0.193.0+, #3095):
   * `"auto"` (the server's default) or `"off"`. `"auto"` is the behaviour
   * before the setting: the mark runs while `user_facts_lane` is on, where
   * the deployment runs it and, where it is a plan feature, the plan
   * includes it. `"off"`: no memory of the context is sent to the judge
   * model for the mark, and the user facts lane returns `fact` memories
   * only; marks already stored are kept and not read, so `"auto"` again
   * needs no second judgement for them. Changing it takes the context
   * owner or a workspace owner/admin in every deployment state
   * ({@link KaguraPermissionError} with `requiredRole` `"owner"` for an
   * editor); sending the stored value is a no-op. It is accepted while the
   * lane is off, and one call can turn the lane on with `"off"`
   * (`userFactsLane: true, userFactMark: "off"`), so nothing is judged in
   * between. `config.user_fact_mark` echoes it. Sent only when set, as
   * given: the server refuses another value with `invalid_search_config`,
   * and a server before v0.193.0 (from v0.82.0) refuses the argument with
   * `invalid_argument`, changing nothing.
   */
  userFactMark?: "auto" | "off";
}

export interface RecordMeasurementOptions {
  /** Target context UUID; the series is scoped to it. */
  contextId: string;
  /**
   * Series name, e.g. `"weight_kg"` (1-64 characters). Reuse the exact
   * name to extend a series.
   */
  metric: string;
  /** The observed value: a finite number. NaN and infinity are refused. */
  value: number;
  /**
   * Observation time. A string is sent as given (ISO 8601; naive means
   * **UTC** to the server, not local time), a `Date` as its UTC instant.
   * Omit for "now"; pass it to backdate an import.
   */
  measuredAt?: string | Date;
  /** Display unit, e.g. `"kg"` (1-32 characters). */
  unit?: string;
  /** JSON metadata stored with the observation (device, source, notes). */
  details?: Record<string, unknown>;
}

export interface RecallSeriesOptions {
  contextId: string;
  /** Series name as recorded (1-64 characters). */
  metric: string;
  /** Bucket size. Omit for the server default, `"day"`. */
  period?: MeasurementPeriod;
  /**
   * Per-bucket aggregate; `"last"` is the most recent value in the
   * bucket. Omit for the server default, `"avg"`.
   */
  agg?: MeasurementAggregate;
  /**
   * Window start, inclusive: an ISO 8601 string sent as given (naive =
   * UTC) or a `Date`. Omit for `end` minus 30 days.
   */
  start?: string | Date;
  /**
   * Window end, exclusive (naive = UTC). Omit for "now". The window may
   * span at most 365 days: the server refuses a wider one.
   */
  end?: string | Date;
}

/**
 * Filters on the memory an observation was stored with, for
 * {@link ListMeasurementMetricsOptions} and {@link ListMeasurementsOptions}.
 * With any of them set, an observation recorded on its own
 * ({@link KaguraClient.recordMeasurement}) never matches, not even
 * `sourceRef: "unknown"`.
 */
export interface MeasurementMemoryFilters {
  /**
   * The memory's current tags, by exact spelling (memory-cloud#3345): it
   * carries any of them, or every one with `tagsMatch: "all"`. The server
   * refuses an empty list and more than 50 tags (`validation_error`).
   */
  tags?: readonly string[];
  /** `"any"` (server default) or `"all"`; needs `tags`. */
  tagsMatch?: "any" | "all";
  /**
   * The memory's `source_ref` (`ReferenceMemory.source_ref`), or
   * `"unknown"` for memories with no recorded source (memory-cloud#3346);
   * the server refuses any other value (`validation_error`).
   */
  sourceRef?: string;
}

export interface ListMeasurementMetricsOptions extends MeasurementMemoryFilters {
  contextId: string;
  /** `next_cursor` of the previous page; send the same filters with it. */
  cursor?: string;
  /** Rows per page (server default 50, clamped to 1-100). */
  limit?: number;
}

export interface ListMeasurementsOptions extends MeasurementMemoryFilters {
  contextId: string;
  /** One series only, by its exact name (1-64 characters). Omit for all. */
  metric?: string;
  /**
   * `"all"`, `"unitless"` (recorded without a unit) or `"exact"` (needs
   * {@link unit}). Omit for the server's default: `"exact"` when `unit` is
   * given, else `"all"`.
   */
  unitMode?: MeasurementUnitMode;
  /**
   * The exact unit as recorded (1-32 characters), case-sensitive and never
   * converted. The server refuses it beside a `unitMode` other than
   * `"exact"`.
   */
  unit?: string;
  /**
   * Observed at or after: an ISO 8601 string sent as given (naive = UTC) or
   * a `Date`. Nothing else is read: no Unix time, no `"7d"`
   * (`validation_error`). Unlike {@link RecallSeriesOptions}, no bound has a
   * default and the window has no maximum.
   */
  start?: string | Date;
  /** Observed before (exclusive), in the same forms; later than `start`. */
  end?: string | Date;
  /** `next_cursor` of the previous page; send the same filters with it. */
  cursor?: string;
  /** Rows per page (server default 50, clamped to 1-100). */
  limit?: number;
}

// ---------------------------------------------------------------------------
// Session tools (memory-cloud v0.93.0+, SDK issue #86): options
// ---------------------------------------------------------------------------

export interface BootstrapOptions {
  contextId: string;
  /**
   * Start of the `changes` window: ISO 8601 (naive = UTC), a `Date` (sent
   * as its UTC instant), or `"<N>d"` for N days back (`"0d"` to `"999d"`).
   * Omit for the server's `"7d"`.
   */
  since?: string | Date;
  /** The lanes to compose, a non-empty subset of `pinned`, `upcoming`, `changes`. Omit for all. */
  include?: readonly BootstrapComponentName[];
  /**
   * Reply budget in characters, not tokens, 2,000-100,000 (server default
   * 20,000). Over budget the full format first leaves `context_summary`
   * out of the pinned rows (`context_summary_omitted`), then each lane
   * keeps the prefix that fits (`truncated`). Below 10,000 needs
   * memory-cloud v0.115.0+ (#2126); an older server refuses it
   * (`validation_error`).
   */
  maxChars?: number;
  /**
   * `"index"` for pointer rows (pinned keeps its text; guardrail, upcoming
   * and change rows carry an 80-character `summary` with `summary_cut`; no
   * `instructions`) or `"full"`. Omitted, the server picks `"index"` below
   * `maxChars` 10,000 and `"full"` otherwise. Needs memory-cloud v0.115.0+
   * (#2126): v0.93.0-v0.114.x refuse the argument (`invalid_argument`).
   */
  format?: BootstrapFormat;
  /**
   * `true` also lists stored conversation turns in the `changes` lane
   * (memory-cloud v0.193.0+, #3091), which leaves them out by default. Sent
   * as `include_turns` only when set; a server before v0.193.0 refuses the
   * argument (`invalid_argument`).
   */
  includeTurns?: boolean;
}

export interface ChangesSinceOptions {
  contextId: string;
  /**
   * Window start, inclusive: ISO 8601 (naive = UTC), a `Date` (sent as its
   * UTC instant), or `"<N>d"` for N days back (`"0d"` to `"999d"`;
   * memory-cloud v0.212.0+, memory-cloud#3246; an older server refuses it
   * with `validation_error`). A string is sent as written. Only days:
   * `"24h"` is refused.
   */
  since: string | Date;
  /** Window end, exclusive (later than `since`), in the same forms. Omit for now. */
  until?: string | Date;
  /**
   * Kinds to include, a non-empty subset of `created`, `updated`,
   * `superseded`, `forgotten`, `restored` — or, with `sessionId` / `byMe`,
   * of `created`, `updated`, `forgotten`, `restored`. Outside those two,
   * `restored` needs memory-cloud v0.208.0+ (#3216); an older server
   * refuses it there (`validation_error`). Omit for all.
   */
  kinds?: readonly string[];
  /**
   * `next_cursor` of the previous page. Send it with the same arguments as
   * that page; with a `"<N>d"` the server keeps the first page's window.
   */
  cursor?: string;
  /** Changes per page (server default 50, clamped to 1-100). */
  limit?: number;
  /**
   * Only that session's writes — a `session_id` a write returned
   * (memory-cloud v0.113.0+, #2044). Another principal's session lists
   * nothing, unless the caller owns the context.
   */
  sessionId?: string;
  /**
   * `true` lists only the caller's own writes, in any session (memory-cloud
   * v0.114.0+, #2121) — what `rollbackSession({ since })` would address.
   * Sent when set, `false` included.
   */
  byMe?: boolean;
  /** Reply budget in characters, 10,000-100,000 (server default 20,000); a cut page sets `truncated`. */
  maxChars?: number;
  /**
   * `true` also lists the changes of stored conversation turns
   * (memory-cloud v0.193.0+, #3091), which are left out by default. Sent as
   * `include_turns` only when set; a server before v0.193.0 refuses the
   * argument (`invalid_argument`).
   */
  includeTurns?: boolean;
}

export interface ListMatchingOptions {
  contextId: string;
  /**
   * Exact-match filters, ANDed: `type`, `scope`, `source_type`,
   * `delivery_mode`, `tags` (+ `tags_match` `any` | `all`,
   * `tags_normalize`), `importance` `{gte|lte|gt|lt}`, `created_after` /
   * `created_before` / `updated_after` / `updated_before` (ISO 8601),
   * `observed_after` / `observed_before` (v0.127.0+), `event_after`
   * (inclusive) / `event_before` (exclusive; v0.152.0+: a memory matches when
   * its event range overlaps the window, one without an event date never
   * does), `source_uri_prefix`, `source_ref` (one memory's `source_ref`, or
   * `"unknown"` for memories with none recorded, never a list; v0.225.0+,
   * and not a filter of `recall`, which refuses it), `trust_tier:
   * "trusted"`, and `details.<key>` — a scalar matched with
   * its stored JSON type (`2` is not `2.0` or `"2"`; v0.96.0+). The server
   * refuses an unknown filter (`validation_error`). Sent when set, `{}`
   * included.
   */
  filters?: Record<string, unknown>;
  /**
   * `"updated_at"` (server default; a never-edited memory sorts by
   * `created_at`), `"created_at"`, `"importance"`, `"observed_at"`
   * (memory-cloud v0.127.0+, #2330) or `"event_start"` (v0.152.0+, #2724);
   * memories without that date go last, in both directions. The id breaks
   * ties.
   */
  orderBy?: ListOrderBy;
  /** `"asc"` or `"desc"` (server default). */
  direction?: "asc" | "desc";
  /** `next_cursor` of the previous page. */
  cursor?: string;
  /** Memories per page (server default 50, clamped to 1-100). */
  limit?: number;
  /**
   * `true` adds each memory's `details` (dropped first when the reply
   * passes `maxChars`: `details_omitted`). Sent only when `true`.
   */
  includeDetails?: boolean;
  /** Reply budget in characters, 10,000-100,000 (server default 20,000); a cut page sets `truncated`. */
  maxChars?: number;
  /**
   * `true` also lists stored conversation turns (memory-cloud v0.193.0+,
   * #3091), which `list` leaves out unless asked (a `type` filter naming
   * `conversation` lists them too). Sent as `filters.include_turns`, in a
   * copy of {@link filters}, only when set; beside an `include_turns` key in
   * `filters` it throws before any request. A server before v0.193.0
   * refuses the filter (`validation_error`).
   */
  includeTurns?: boolean;
}

/**
 * One `rememberBatch` item: the server's `remember` arguments by their
 * wire names, as sent — no SDK defaults are added, and an undeclared key
 * fails that item (`invalid_argument`; a whole atomic batch is refused).
 * `summary`, `content` and `type` are required: an item without one fails
 * (`missing_fields`) on every server since v0.93.0. An item may repeat the
 * batch's `context_id` but name no other.
 *
 * `dedupe`, `tags_normalize` and `verbose` are batch-level: set them on
 * {@link RememberBatchOptions}. An item that carries one is sent as given,
 * and memory-cloud v0.156.0+ (#2753) decides on it, comparing JSON type and
 * value after `remember`'s string coercion (`"true"` equals `true`, `1` does
 * not): an item that repeats the value set on the batch is accepted, and
 * one that differs from it is refused (`invalid_argument`, that item only).
 * When the batch does not set the key and every otherwise accepted item
 * that carries it agrees on one valid value, the server applies that value
 * to the whole batch and says so in the reply's top-level `lint`
 * (`batch_level_argument`); when those items disagree, or agree on an
 * invalid value, every item that carries the key is refused.
 *
 * Older servers: memory-cloud 0.96.0 – 0.155.x refuse every item that
 * carries one of the three (`invalid_argument` per item: a non-atomic
 * batch writes the other items, an atomic one is refused whole), and
 * 0.93.0 – 0.95.x ignore the item's key and write the item with the
 * batch's setting, so an item's `dedupe: "check"` checks nothing there. On
 * those servers set them on {@link RememberBatchOptions} instead.
 *
 * `observations` and `idempotency_key` are {@link KaguraClient.remember}'s
 * only: an item that carries either fails with `invalid_argument`.
 */
export interface RememberBatchItem {
  summary: string;
  content: string;
  type: string;
  importance?: number;
  tags?: string[];
  source_uri?: string;
  source_type?: SourceType;
  context_summary?: string;
  /** A tool guardrail is `details: { tool_trigger: {...} }`. */
  details?: Record<string, unknown>;
  /** ISO 8601 date or datetime (memory-cloud v0.127.0+). */
  observed_at?: string;
  context?: string;
  delivery_mode?: DeliveryMode;
  linked_memory_ids?: string[];
  linked_source_uris?: string[];
  supersedes?: string;
  context_id?: string;
  [key: string]: unknown;
}

export interface RememberBatchOptions {
  /** Context UUID; it applies to every item. */
  contextId: string;
  /** 1-50 items; see {@link RememberBatchItem}. */
  items: readonly RememberBatchItem[];
  /**
   * `true`: all or nothing — a failing item, or a `dedupe: "check"`
   * candidate, rolls everything back and the other items come back
   * `skipped`. Server default `false`: each item is written and reported
   * on its own.
   */
  atomic?: boolean;
  /**
   * As `remember`'s, applied per item: `"suggest"` (server default),
   * `"check"` (a near-duplicate comes back as a `duplicate_candidate` row
   * instead of being written) or `"off"`.
   */
  dedupe?: DedupeMode;
  /** `true` stores each item's tags under the context's established spelling (reported in `lint`). */
  tagsNormalize?: boolean;
  /** `true` keeps `persistence.detail` on each row. */
  verbose?: boolean;
}

export interface ForgetOptions {
  /**
   * The call's context. It filters `query`; it does not filter `memoryId`,
   * which is deleted wherever it is (the reply's `context_mismatch` names
   * this context when the memory was in another, memory-cloud v0.211.0+).
   */
  contextId: string;
  /** UUID of one memory to delete. */
  memoryId?: string;
  /** Search query to find and delete matching memories. */
  query?: string;
  /** Number of memories to delete in query mode (default 10). */
  k?: number;
  /** Not in this mode: see {@link ForgetByIdsOptions}. */
  memoryIds?: undefined;
}

export interface ForgetByIdsOptions {
  /**
   * The call's context. It does not filter `memoryIds`: each is deleted
   * wherever it is, and a deleted row from another context carries
   * `context_mismatch` naming this one (memory-cloud v0.211.0+).
   */
  contextId: string;
  /**
   * 1-50 distinct memory UUIDs to delete in one call (memory-cloud
   * v0.117.0+, #2127), each exactly as `memoryId` would and committed on
   * its own. Not combined with `memoryId`, `query` or `k`.
   */
  memoryIds: readonly string[];
  memoryId?: undefined;
  query?: undefined;
  k?: undefined;
}

export interface RestoreMemoryOptions {
  /** UUID of the memory `forget` deleted. */
  memoryId: string;
  /**
   * Restore it only if it is in this context — a filter, sent only when
   * set. Omitted, the memory is found wherever it is: `forget` deletes by
   * id in any context, so no default context is ever filled in.
   */
  contextId?: string;
}

export interface DescribeToolsOptions {
  /** Case-insensitive substring narrowing the hidden-tool list by name, title or summary. */
  query?: string;
  /** Up to 20 tool names whose complete definitions to return instead of the list. */
  names?: readonly string[];
}

export interface ListRevisionsOptions {
  contextId: string;
  memoryId: string;
  /** Events per page (server default 20, clamped to 1-100). */
  limit?: number;
  /** `next_cursor` of the previous page. */
  cursor?: string;
  /** Reply budget in characters, 10,000-100,000 (server default 20,000); a cut page sets `truncated`. */
  maxChars?: number;
}

export interface RollbackSessionOptions {
  contextId: string;
  /**
   * The session whose writes to undo — the `session_id` a `remember` /
   * `updateMemory` / `forget` / `rememberBatch` reply returned.
   */
  sessionId?: string;
  /**
   * Instead of `sessionId`: undo the caller's own writes since then (ISO
   * 8601, naive = UTC, or a `Date`; memory-cloud v0.114.0+, #2121).
   * Preview them with `changesSince({ since, byMe: true })`. The `"<N>d"`
   * form of `changesSince` is not accepted here.
   */
  since?: string | Date;
  /**
   * Window end, exclusive, at most 7 days after `since`. Omit for now, or
   * for the end of the caller's unfinished rollback of a window from the
   * same `since`.
   */
  until?: string | Date;
  /**
   * `true` (default) only plans and changes nothing; `false` rolls back.
   * Always sent, so the plan-only default never depends on the server's.
   */
  dryRun?: boolean;
}

/** The series-name cap the server enforces, in characters (code points). */
const METRIC_MAX_LEN = 64;
/** The unit cap the server enforces, in characters (code points). */
const UNIT_MAX_LEN = 32;

/**
 * Refuse a series name the server would refuse — the Python SDK's
 * `_validate_metric`, with its messages. Python's `len` counts code
 * points, so an emoji is one character, not two.
 */
function validateMetric(metric: unknown): void {
  if (typeof metric !== "string" || metric === "") {
    throw new Error(`metric must be a non-empty string, got ${pyRepr(metric)}`);
  }
  const length = [...metric].length;
  if (length > METRIC_MAX_LEN) {
    throw new Error(`metric must be at most ${METRIC_MAX_LEN} characters, got ${length}`);
  }
}

/** Refuse a unit the server would refuse, in the Python SDK's words. */
function validateUnit(unit: unknown): void {
  if (typeof unit !== "string" || unit === "" || [...unit].length > UNIT_MAX_LEN) {
    throw new Error(
      `unit must be a non-empty string of at most ${UNIT_MAX_LEN} characters, got ${pyRepr(unit)}`,
    );
  }
}

/**
 * The measurement value to send, or the Python SDK's
 * `_validate_measurement_value` error: a string or a boolean is refused
 * rather than coerced, and NaN or infinity would poison every aggregate
 * of the series. A bigint is Python's int, a number like any other,
 * refused only past the float range.
 */
function measurementValue(value: unknown): number {
  const number = typeof value === "bigint" ? Number(value) : value;
  if (typeof number !== "number") {
    throw new Error(`value must be a number, got ${pyTypeName(number)}`);
  }
  if (!Number.isFinite(number)) {
    throw new Error("value must be finite (NaN and infinity are rejected)");
  }
  return number;
}

/**
 * A time argument for a tool that takes ISO 8601 strings — the Python
 * SDK's `_iso_arg`. A string passes untouched for the server to parse. A
 * `Date` has no naive form, so it is sent as its UTC instant
 * (`toISOString()`), which the server reads as the same moment.
 */
function isoArg(value: string | Date, label: string): string {
  if (!(value instanceof Date)) return value;
  // toISOString() throws a bare RangeError on an Invalid Date.
  if (Number.isNaN(value.getTime())) throw new Error(`${label} must be a valid Date`);
  return value.toISOString();
}

/**
 * A `datetime` field of the measurement models, read as the server sent
 * it. The server writes these `Z`-tagged; re-rendering them as pydantic
 * does would reproduce the same text, so the string passes through
 * unchanged and unparsed. A value that is no string at all is refused, as
 * pydantic refuses a null, a bool, a list or an object; a number, which
 * pydantic reads as a Unix time, is refused too, so the field stays the
 * string its type promises.
 */
const datetimeText: Coercer<string> = (value) => {
  if (typeof value !== "string") return { ok: false, msg: "Input should be a valid datetime" };
  // The Python model's datetime field refuses a lone surrogate first (#69).
  return hasLoneSurrogate(value) ? { ok: false, msg: STRING_UNICODE } : { ok: true, value };
};

/**
 * Read a `record_measurement` payload as the Python SDK's
 * `MeasurementResult` model reads it: the model's keys in its order, the
 * `status` and `unit` defaults filled, fields it does not name dropped.
 *
 * @throws KaguraResponseError in the Python SDK's words.
 */
function readMeasurementResult(data: unknown): MeasurementResult {
  const r = new ResponseReader("record_measurement", "MeasurementResult");
  const obj = r.object(data);
  let result: MeasurementResult | undefined;
  if (obj !== null) {
    // In the model's field order: pydantic reports problems in that order.
    result = {
      status: r.field(obj, "status", laxStr, { default: "success" }),
      measurement_id: r.field(obj, "measurement_id", laxStr),
      metric: r.field(obj, "metric", laxStr),
      measured_at: r.field(obj, "measured_at", datetimeText),
      value: r.field(obj, "value", laxFloat),
      unit: r.field(obj, "unit", nullable(laxStr), { default: null }),
    };
  }
  r.check();
  return result!;
}

/**
 * A partial rollback's `rollback_summary` checked as the Python SDK's
 * `RollbackSummary` model checks it, and returned as it arrived.
 *
 * @throws KaguraResponseError in the Python SDK's words.
 */
function readRollbackSummary(raw: unknown, operation: string): RollbackSummary {
  readModel(raw, ROLLBACK_SUMMARY, operation);
  return raw as RollbackSummary;
}

/** `CapacityLock`'s counts, in the Python model's declaration order. */
const CAPACITY_LOCK_COUNTS = [
  "memory_count",
  "memory_limit",
  "over_memories",
  "used_bytes",
  "storage_limit_bytes",
  "over_bytes",
] as const;

/**
 * A `get_usage` reply's `capacity_lock` checked as the Python SDK's
 * `UsageInfo.capacity_lock: CapacityLock | None` checks it, and the reply
 * returned as it arrived: absent or `null` is no lock (a server older
 * than v0.99.0, or a workspace within its capacity); an object has every
 * field optional and nullable, the counts integers and `purge_at` a
 * timestamp. The rest of the reply is not checked, as before.
 *
 * @throws KaguraResponseError in the Python SDK's words.
 */
function readUsageInfo(result: ToolResult): UsageInfo {
  const lock = result.capacity_lock;
  if (lock === undefined || lock === null) {
    return result as unknown as UsageInfo;
  }
  const r = new ResponseReader("get_usage", "UsageInfo");
  const at: Loc = ["capacity_lock"];
  const obj = r.object(lock, at, "CapacityLock");
  if (obj !== null) {
    for (const key of CAPACITY_LOCK_COUNTS) r.field(obj, key, nullable(laxInt), { at, default: null });
    r.field(obj, "cleanup_url", nullable(laxStr), { at, default: null });
    r.field(obj, "help", nullable(laxStr), { at, default: null });
    r.field(obj, "purge_at", nullable(datetimeText), { at, default: null });
  }
  r.check();
  return result as unknown as UsageInfo;
}

// ---------------------------------------------------------------------------
// memory-cloud v0.82.0 bounds (#1743): write caps and cursor paging
// ---------------------------------------------------------------------------

/** `remember` / `updateMemory` tag caps (server `MEMORY_TAGS_MAX_COUNT` / `MEMORY_TAG_MAX_CHARS`). */
const MEMORY_TAGS_MAX_COUNT = 50;
const MEMORY_TAG_MAX_CHARS = 100;
/** `setState` value cap (server `STATE_VALUE_MAX_CHARS`), in characters of compact JSON. */
const STATE_VALUE_MAX_CHARS = 16_384;
/** Pages a plain-list method follows before giving up on an unfinished list. */
const MAX_AUTO_PAGES = 50;
/** `list_edges` per-direction clamp (server `LIST_EDGES_MAX_LIMIT`). */
const LIST_EDGES_MAX_LIMIT = 200;
/** `get_sleep_report` envelope keys merged into the flattened report. */
const SLEEP_REPORT_ENVELOPE_KEYS = [
  "actions",
  "action_count",
  "actions_has_more",
  "actions_next_cursor",
  "note",
  "withheld",
] as const;

/** How far the two hybrid weights may sum from 1 (memory-cloud#3149). */
const HYBRID_WEIGHT_SUM_TOLERANCE = 1e-6;

/**
 * Check recall's per-request hybrid weights (memory-cloud v0.200.0+,
 * memory-cloud#3149) as the server does, before any request: both or
 * neither, each a finite number from 0 to 1 (a boolean or a string is not
 * one), the two summing to 1 within 1e-6, and no `searchMode` but
 * `"hybrid"`.
 *
 * @param names How the messages name the options: `"wire"` (snake_case)
 *   for the CLI, whose `Error:` lines are the Python CLI's.
 * @returns The two weights to send, or `undefined` when neither is set.
 * @internal Not exported from the package entry point.
 * @throws Error in the Python SDK's words, naming the rule the weights break.
 */
export function validateHybridWeights(
  semanticWeight: unknown,
  bm25Weight: unknown,
  searchMode: unknown,
  names: ArgNames = "options",
): { semanticWeight: number; bm25Weight: number } | undefined {
  const semanticName = argName(names, "semanticWeight");
  const bm25Name = argName(names, "bm25Weight");
  const semanticSet = isSet(semanticWeight);
  const bm25Set = isSet(bm25Weight);
  if (!semanticSet && !bm25Set) return undefined;
  if (!semanticSet || !bm25Set) {
    throw new Error(`${semanticName} and ${bm25Name} go together: pass both or neither`);
  }
  for (const [name, value] of [
    [semanticName, semanticWeight],
    [bm25Name, bm25Weight],
  ] as const) {
    if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new Error(`${name} must be a number from 0 to 1, got ${pyRepr(value)}`);
    }
  }
  const semantic = semanticWeight as number;
  const bm25 = bm25Weight as number;
  if (Math.abs(semantic + bm25 - 1) > HYBRID_WEIGHT_SUM_TOLERANCE) {
    // The CLI's weights are click floats, which Python prints as `0.0`.
    const show = names === "wire" ? pyFloatRepr : String;
    throw new Error(
      `${semanticName} and ${bm25Name} must sum to 1, got ${show(semantic)} + ${show(bm25)} = ${show(semantic + bm25)}`,
    );
  }
  // recall sends no search_mode for an empty one, as for undefined.
  if (searchMode && searchMode !== "hybrid") {
    throw new Error(
      `${semanticName} and ${bm25Name} need ${argName(names, "searchMode")} 'hybrid', got ${pyRepr(searchMode)}`,
    );
  }
  return { semanticWeight: semantic, bm25Weight: bm25 };
}

/**
 * Refuse a `tags` list the server would refuse on a write, before any
 * request: more than 50 tags, or a tag longer than 100 characters. Measured
 * as the server measures it, and as Python's `_validate_memory_tags` does:
 * the list as given (no trimming or deduplication) and each tag's length
 * in code points. `updateMemory`'s `addTags` takes the same caps
 * (memory-cloud v0.140.0, #2585); `name` is the option the message names.
 *
 * @throws Error in the Python SDK's words.
 */
function validateMemoryTags(tags: readonly unknown[] | null | undefined, name = "tags"): void {
  if (!Array.isArray(tags)) return;
  if (tags.length > MEMORY_TAGS_MAX_COUNT) {
    throw new Error(`${name} accepts at most ${MEMORY_TAGS_MAX_COUNT} tags, got ${tags.length}`);
  }
  let longest = 0;
  for (const tag of tags) {
    if (typeof tag === "string") longest = Math.max(longest, [...tag].length);
  }
  if (longest > MEMORY_TAG_MAX_CHARS) {
    throw new Error(`each tag must be at most ${MEMORY_TAG_MAX_CHARS} characters, got ${longest}`);
  }
}

// ---------------------------------------------------------------------------
// remember / updateMemory arguments of memory-cloud v0.93.0-v0.140.0 (#87)
// ---------------------------------------------------------------------------

/**
 * How a local check names the argument it refuses: `"options"` by this
 * SDK's option names (`observedAt`, `addTags`), `"wire"` by the server's
 * (`observed_at`, `add_tags`), which the Python SDK's messages use — and
 * so the `kagura-memory` CLI, which prints them as the Python CLI does.
 *
 * @internal Not exported from the package entry point.
 */
export type ArgNames = "options" | "wire";

/** `option` as `names` writes it. */
function argName(names: ArgNames, option: string): string {
  return names === "options" ? option : option.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
}

/** The accepted `observed_at` input forms (memory-cloud `utils/observed_at.py`, #2330). */
const OBSERVED_AT_MAX_CHARS = 40;
const OBSERVED_DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/;
const OBSERVED_DATETIME =
  /^([0-9]{4})-([0-9]{2})-([0-9]{2})T([0-9]{2}):([0-9]{2}):([0-9]{2})(?:\.[0-9]+)?(Z|([+-])([0-9]{2}):([0-9]{2}))?$/;
const OBSERVED_AT_HINT = "must be an ISO 8601 date (2024-03-07) or datetime (2024-03-07T10:00:00Z)";

/** Days since 0001-01-01 of a proleptic Gregorian date. */
function dayNumber(year: number, month: number, day: number): number {
  const y = month <= 2 ? year - 1 : year;
  const m = month <= 2 ? month + 12 : month;
  return 365 * y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + Math.floor((153 * (m - 3) + 2) / 5) + day - 307;
}

/** Whether `year-month-day` is a real day of years 1-9999, as `date.fromisoformat` decides. */
function isCalendarDay(year: number, month: number, day: number): boolean {
  if (year < 1 || month < 1 || month > 12 || day < 1) return false;
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lengths = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  return day <= lengths[month - 1]!;
}

const FIRST_MINUTE = dayNumber(1, 1, 1) * 1440;
const LAST_MINUTE = dayNumber(9999, 12, 31) * 1440 + 1439;

/** Whether `text` (stripped) is an `observed_at` the server's parser takes. */
function isObservedAtText(text: string): boolean {
  const date = OBSERVED_DATE.exec(text);
  if (date !== null) {
    return isCalendarDay(Number(date[1]), Number(date[2]), Number(date[3]));
  }
  const at = OBSERVED_DATETIME.exec(text);
  if (at === null) return false;
  const [year, month, day, hour, minute, second] = at.slice(1, 7).map(Number) as [
    number,
    number,
    number,
    number,
    number,
    number,
  ];
  // Python's fromisoformat: hour 0-23 (the server runs 3.11, which also
  // refuses 24:00:00), no leap second, an offset under 24 hours.
  if (!isCalendarDay(year, month, day) || hour > 23 || minute > 59 || second > 59) return false;
  if (at[8] === undefined) return true;
  // fromisoformat does not range-check the offset's minutes: `+00:60` is
  // one hour and `+05:99` 6:39 (CPython 3.11, the server's, and 3.14).
  // Only the whole offset must stay under 24 hours.
  const offset = Number(at[9]) * 60 + Number(at[10]);
  if (offset >= 24 * 60) return false;
  // The conversion to UTC must stay inside years 1-9999 (an OverflowError
  // on the server).
  const sign = at[8] === "-" ? -1 : 1;
  const utc = dayNumber(year, month, day) * 1440 + hour * 60 + minute - sign * offset;
  return utc >= FIRST_MINUTE && utc <= LAST_MINUTE;
}

/**
 * Render an `observedAt` argument and refuse a form the server refuses —
 * the port of Python's `_observed_at_arg` (0.44.0).
 *
 * A `Date` becomes the server's stored form, `YYYY-MM-DDTHH:MM:SSZ`, its
 * UTC instant with the fractional seconds dropped as the server drops
 * them. A string is sent as given once it passes the server's own checks
 * (memory-cloud v0.127.0, #2330): at most 40 characters as sent (in code
 * points), then, stripped as Python strips, a date `YYYY-MM-DD` or
 * `YYYY-MM-DDTHH:MM:SS` with optional fractional seconds and an optional
 * `Z` / `±HH:MM` offset, a real calendar day and time, and an instant in
 * UTC years 1-9999.
 *
 * @throws Error `<name> must be an ISO 8601 date … , got <value>`.
 */
function observedAtArg(value: unknown, name: string): string {
  if (value instanceof Date) {
    const time = value.getTime();
    const year = value.getUTCFullYear();
    if (Number.isNaN(time) || year < 1 || year > 9999) {
      throw new Error(`${name} ${OBSERVED_AT_HINT}, got ${Number.isNaN(time) ? "an invalid Date" : value.toISOString()}`);
    }
    const pad = (n: number, width = 2) => String(n).padStart(width, "0");
    return (
      `${pad(year, 4)}-${pad(value.getUTCMonth() + 1)}-${pad(value.getUTCDate())}` +
      `T${pad(value.getUTCHours())}:${pad(value.getUTCMinutes())}:${pad(value.getUTCSeconds())}Z`
    );
  }
  if (typeof value !== "string") {
    throw new Error(`${name} ${OBSERVED_AT_HINT}, got ${pyTypeName(value)}`);
  }
  const text = pyStrip(value);
  if (!text || [...value].length > OBSERVED_AT_MAX_CHARS || !isObservedAtText(text)) {
    throw new Error(`${name} ${OBSERVED_AT_HINT}, got ${pyRepr(value)}`);
  }
  return value;
}

/**
 * Refuse an `observed_at` that `details` contradicts, as the server does
 * (Python's `_check_observed_at_agrees`): it folds the argument into
 * `details.observed_at` and compares the two as sent, so a `detailsPatch`
 * `observed_at: null` — a key delete — disagrees too.
 */
function checkObservedAtAgrees(
  observed: string,
  details: Record<string, unknown> | null | undefined,
  detailsName: string,
  observedName: string,
): void {
  if (isSet(details) && Object.prototype.hasOwnProperty.call(details, "observed_at") && details.observed_at !== observed) {
    throw new Error(
      `${detailsName}['observed_at'] and ${observedName} disagree; give one of them ` +
        "(the server answers validation_error)",
    );
  }
}

/**
 * Merge a `toolTrigger` option into the details payload (Python's
 * `_details_with_tool_trigger`): a new object, the caller's never mutated.
 * Supplying the trigger both ways is refused rather than resolved, so
 * neither value is quietly dropped. The trigger is forwarded as given for
 * the server to validate (it refuses `"match": null`).
 */
function detailsWithToolTrigger(
  details: Record<string, unknown> | null | undefined,
  toolTrigger: unknown,
  detailsName: string,
  names: ArgNames,
): Record<string, unknown> | null | undefined {
  if (!isSet(toolTrigger)) return details;
  if (isSet(details) && Object.prototype.hasOwnProperty.call(details, "tool_trigger")) {
    throw new Error(
      `Pass the guardrail either as ${argName(names, "toolTrigger")} or as ` +
        `${detailsName}['tool_trigger'], not both`,
    );
  }
  return { ...(details ?? {}), tool_trigger: toolTrigger };
}

/** A reply a fail-open read rewrote → the reply as the server sent it. */
const SENT_REPLIES = new WeakMap<object, ToolResult>();

/**
 * The reply `result` was made from, as the server sent it: `result` itself
 * unless a fail-open read rewrote it (dropped `plan_headroom` or `lint`
 * entries, or nulled an unreadable `notices`, `questions` or `guardrails`
 * block). For the `kagura-memory` CLI's `remember` / `update-memory`, which print the
 * reply as the Python CLI prints its SDK's unchecked dict. Internal: not
 * exported from the package entry point.
 */
export function sentReply(result: object): ToolResult {
  return SENT_REPLIES.get(result) ?? (result as ToolResult);
}

/**
 * `out`, a rewrite of `reply`, registered for {@link sentReply} with the
 * reply as the server sent it: `reply`'s own sent reply when `reply` is
 * itself a rewrite, so a chain of fail-open reads keeps the original.
 */
function rewritten(reply: ToolResult, out: ToolResult): ToolResult {
  SENT_REPLIES.set(out, sentReply(reply));
  return out;
}

/**
 * `reply` with its list `key` read fail-open, as the Python SDK's
 * `PlanHeadroom` field type reads `plan_headroom` (memory-cloud v0.142.0+,
 * #2615) and as this SDK reads `remember_batch`'s top-level `lint`
 * (v0.156.0+, #2753): an entry `model` cannot read is dropped, and a value
 * that is not a list, or keeps no entry, is left out. A list that reads
 * whole is returned as sent, and so is a reply without the key. A reply it
 * changes keeps the one sent for {@link sentReply}.
 *
 * @param read The reply's model reading, when the caller has one
 *   (`readModel` of a model whose `key` is a `failOpenList` of `model`): a
 *   list as long as the one sent says every entry reads, `null` that none
 *   does, so the entries are read again only when some were dropped.
 */
function withReadableFailOpenList(
  reply: ToolResult,
  key: string,
  model: Model,
  operation: string,
  read?: Record<string, unknown>,
): ToolResult {
  if (!Object.prototype.hasOwnProperty.call(reply, key)) return reply;
  const sent = reply[key];
  const modelRead = read?.[key] as unknown[] | null | undefined;
  if (Array.isArray(sent) && Array.isArray(modelRead) && modelRead.length === sent.length) return reply;
  const entries = modelRead === null ? undefined : readableEntries(sent, model, operation);
  if (entries !== undefined && entries.length === (sent as unknown[]).length) return reply;
  const out: ToolResult = { ...reply };
  if (entries === undefined) {
    delete out[key];
  } else {
    out[key] = entries;
  }
  return rewritten(reply, out);
}

/**
 * `sent` with each of `keys` that its model read as `null` set to `null`:
 * a field that is absent or unreadable. `sent` itself when there is none.
 */
function withLenientNulls(
  sent: Record<string, unknown>,
  read: Record<string, unknown>,
  keys: readonly string[],
): Record<string, unknown> {
  const unread = keys.filter((key) => read[key] === null && sent[key] !== null);
  if (unread.length === 0) return sent;
  return { ...sent, ...Object.fromEntries(unread.map((key) => [key, null])) };
}

/**
 * `reply` with its `key` block of `{provenance, items}` read fail-open, as
 * `plan_headroom` is: `notices` (memory-cloud v0.161.0+, #2762) or
 * `questions` (v0.213.0+, #3245). An item without its readable text is
 * dropped from `items`, another field of `lenient` that is absent or
 * unreadable is `null` (the item is kept: the server has already counted it
 * delivered), as is an unreadable `provenance` of `questions`, and a block
 * the model cannot read (no object, no readable item) is `null`. The items are returned as sent otherwise, and a block
 * that reads whole is the block as sent, as is a reply without the key. A
 * reply it changes keeps the one sent for {@link sentReply}.
 *
 * @param read The reply's `BOOTSTRAP_RESPONSE` reading, whose block is this read.
 */
function withReadableItems(
  reply: ToolResult,
  read: Record<string, unknown>,
  key: "notices" | "questions",
  model: Model,
  lenient: readonly string[],
): ToolResult {
  if (!Object.prototype.hasOwnProperty.call(reply, key)) return reply;
  const block = read[key] as { provenance?: unknown; items: Record<string, unknown>[] } | null | undefined;
  if (block === null || block === undefined) {
    return rewritten(reply, { ...reply, [key]: null });
  }
  const sent = reply[key] as Record<string, unknown>;
  const sentItems = sent.items as unknown[];
  // Every item read: the model's reads line up with the items sent.
  const pairs: Array<[unknown, Record<string, unknown>]> =
    block.items.length === sentItems.length
      ? sentItems.map((entry, index) => [entry, block.items[index]!])
      : (readablePairs(sentItems, model, "bootstrap") ?? []);
  const items = pairs.map(([entry, entryRead]) =>
    withLenientNulls(entry as Record<string, unknown>, entryRead, lenient),
  );
  // An absent `provenance` stays absent; only one sent and unreadable is null.
  const unreadProvenance = isSet(sent.provenance) && block.provenance === null;
  const changed =
    unreadProvenance || items.length !== sentItems.length || items.some((item, index) => item !== sentItems[index]);
  if (!changed) return reply;
  const out = { ...sent, ...(unreadProvenance ? { provenance: null } : {}), items };
  return rewritten(reply, { ...reply, [key]: out });
}

/** `reference`'s selectable fields (server `_REFERENCE_FIELDS`), in the server's order. */
const REFERENCE_FIELDS: readonly ReferenceField[] = ["content", "details", "context", "links"];

/**
 * Check `reference`'s reply before returning it as the server sent it:
 * `status` a string and `memory` an object, the two fields
 * {@link ReferenceResponse} declares required. Nothing else is read or
 * changed, so every other key passes through. (The Python SDK returns the
 * dict unchecked; the `kagura-memory` CLI reads the raw reply, as the
 * Python CLI does.)
 *
 * @throws KaguraResponseError naming the tool and the failing fields,
 *   e.g. `reference: unexpected server response for ReferenceResponse
 *   (memory: Field required)`.
 */
function checkReferenceReply(result: ToolResult): void {
  const r = new ResponseReader("reference", "ReferenceResponse");
  r.field(result, "status", laxStr);
  const memory = Object.prototype.hasOwnProperty.call(result, "memory") ? result.memory : undefined;
  if (memory === undefined) {
    r.issue(["memory"], "Field required");
  } else {
    r.object(memory, ["memory"], "ReferenceMemory");
  }
  r.check();
}

/**
 * `remember`'s `observations` by their wire names, each metric, value, unit
 * and time checked as `recordMeasurement` checks its own. Everything else
 * (the count, the key they need) is the server's to refuse; so is a key
 * this SDK does not know, which is sent rather than dropped: `measured_at`
 * lost in silence would store the observation as of now.
 */
function observationsArg(observations: unknown, names: ArgNames): Record<string, unknown>[] {
  if (!Array.isArray(observations)) {
    throw new Error(`observations must be a list of dicts, got ${pyTypeName(observations)}`);
  }
  return observations.map((item: unknown, index) => {
    if (!isRecord(item)) {
      throw new Error(`observations[${index}] must be a dict, got ${pyTypeName(item)}`);
    }
    const { metric, value, unit, measuredAt, ...rest } = item;
    try {
      validateMetric(metric);
      const wire: Record<string, unknown> = { ...rest, metric, value: measurementValue(value) };
      if (isSet(unit)) {
        validateUnit(unit);
        wire.unit = unit;
      }
      if (isSet(measuredAt)) {
        wire.measured_at = isoArg(measuredAt as string | Date, argName(names, "measuredAt"));
      }
      return wire;
    } catch (e) {
      throw new Error(`observations[${index}]: ${excMessage(e)}`);
    }
  });
}

/** The `remember` arguments {@link checkRememberOptions} prepares. */
interface RememberPrepared {
  details: Record<string, unknown> | null | undefined;
  observed: string | undefined;
  observations: Record<string, unknown>[] | undefined;
}

/**
 * Every local check of `remember`, in the Python SDK's order, before any
 * request: the tag caps, `toolTrigger` beside a `details.tool_trigger`, the
 * `observedAt` form and its agreement with `details`, `dedupe`, and each
 * of the `observations`.
 *
 * @param names How the messages name the arguments; see {@link ArgNames}.
 * @returns The details to send (with the trigger merged in), the
 *   `observed_at` text and the observations by their wire names.
 * @throws Error naming the refused argument.
 * @internal Exported for its tests; the CLI marks its options with
 *   {@link pythonOptionNames} instead, so the client checks them once,
 *   in `"wire"` names.
 */
export function checkRememberOptions(options: RememberOptions, names: ArgNames = "options"): RememberPrepared {
  validateMemoryTags(options.tags);
  const details = detailsWithToolTrigger(options.details, options.toolTrigger, "details", names);
  const observedName = argName(names, "observedAt");
  const observed = isSet(options.observedAt) ? observedAtArg(options.observedAt, observedName) : undefined;
  if (observed !== undefined) checkObservedAtAgrees(observed, details, "details", observedName);
  const dedupe: unknown = options.dedupe;
  if (isSet(dedupe) && dedupe !== "suggest" && dedupe !== "check" && dedupe !== "off") {
    throw new Error(`dedupe must be 'suggest', 'check' or 'off', got ${pyRepr(dedupe)}`);
  }
  const observations = isSet(options.observations) ? observationsArg(options.observations, names) : undefined;
  return { details, observed, observations };
}

/** The `updateMemory` arguments {@link checkUpdateMemoryOptions} prepares. */
interface UpdateMemoryPrepared {
  details: Record<string, unknown> | null | undefined;
  detailsPatch: Record<string, unknown> | null | undefined;
  observed: string | undefined;
  expectedVersion: number | undefined;
}

/**
 * Every local check of `updateMemory`, before any request: the port of
 * Python's (0.44.0), which mirrors the server's `UpdateMemoryRequest`
 * rules. Exactly one of `memoryId` / `externalId`; with `externalId`, none
 * of the in-place-only options (the supersede flags, `expectedVersion`,
 * `addTags`, `removeTags`, `detailsPatch`); not both supersede flags; not
 * `tags` beside `addTags` / `removeTags`, nor `details` beside
 * `detailsPatch`; `expectedVersion` an integer ≥ 1; the tag caps on `tags`
 * and `addTags` (never `removeTags`); `toolTrigger` beside the key it would
 * be merged into; the `observedAt` form and its agreement with `details` /
 * `detailsPatch`; and the accept beside any field edit.
 *
 * `externalId` is tested for presence, not truthiness — `""` is still sent
 * and the server counts it as given — where the Python SDK tests its
 * truthiness.
 *
 * @param names How the messages name the arguments; see {@link ArgNames}.
 * @throws Error naming the refused argument.
 * @internal Exported for its tests; the CLI marks its options with
 *   {@link pythonOptionNames} instead, so the client checks them once,
 *   in `"wire"` names.
 */
export function checkUpdateMemoryOptions(
  options: UpdateMemoryOptions,
  names: ArgNames = "options",
): UpdateMemoryPrepared {
  const n = (option: string) => argName(names, option);
  if (!options.memoryId && !options.externalId) {
    throw new Error("Provide exactly one of memoryId or externalId");
  }
  if (options.memoryId && options.externalId) {
    throw new Error("Provide exactly one of memoryId or externalId");
  }
  const partial = (["addTags", "removeTags", "detailsPatch"] as const).filter((key) => isSet(options[key]));
  if (options.externalId !== undefined) {
    // The upsert replaces the memory under a new id: there is no
    // suggestion, version, stored list or stored details to act on.
    if (options.dismissSupersedeCandidate || options.acceptSupersedeCandidate) {
      const flag = options.dismissSupersedeCandidate ? "dismissSupersedeCandidate" : "acceptSupersedeCandidate";
      throw new Error(
        `${n(flag)} requires ${n("memoryId")} (in-place mode); an ${n("externalId")} upsert ` +
          "replaces the memory and its suggestion.",
      );
    }
    if (isSet(options.expectedVersion)) {
      throw new Error(
        `${n("expectedVersion")} requires ${n("memoryId")} (in-place mode); an ${n("externalId")} ` +
          "upsert replaces the memory under a new id.",
      );
    }
    if (partial.length > 0) {
      throw new Error(
        `${partial.map(n).join(", ")} require ${n("memoryId")} (in-place mode); ` +
          `use tags / details with ${n("externalId")}.`,
      );
    }
  }
  if (options.acceptSupersedeCandidate && options.dismissSupersedeCandidate) {
    throw new Error(
      `${n("acceptSupersedeCandidate")} and ${n("dismissSupersedeCandidate")} cannot ` +
        "both be true: accept the suggestion or reject it.",
    );
  }
  if (isSet(options.tags) && (isSet(options.addTags) || isSet(options.removeTags))) {
    throw new Error(
      `tags replaces the stored list and ${n("addTags")} / ${n("removeTags")} edit it; ` +
        "give one or the other.",
    );
  }
  if (isSet(options.details) && isSet(options.detailsPatch)) {
    throw new Error(
      `details replaces the stored details and ${n("detailsPatch")} merges into them; ` +
        "give one or the other.",
    );
  }
  const expectedVersion = isSet(options.expectedVersion)
    ? validateIntRange(n("expectedVersion"), options.expectedVersion, 1)
    : undefined;
  validateMemoryTags(options.tags);
  validateMemoryTags(options.addTags, n("addTags"));
  let details: Record<string, unknown> | null | undefined = options.details;
  let detailsPatch: Record<string, unknown> | null | undefined = options.detailsPatch;
  if (isSet(detailsPatch)) {
    detailsPatch = detailsWithToolTrigger(detailsPatch, options.toolTrigger, n("detailsPatch"), names);
  } else {
    details = detailsWithToolTrigger(details, options.toolTrigger, "details", names);
  }
  const observedName = n("observedAt");
  const observed = isSet(options.observedAt) ? observedAtArg(options.observedAt, observedName) : undefined;
  if (observed !== undefined) {
    checkObservedAtAgrees(observed, details, "details", observedName);
    checkObservedAtAgrees(observed, detailsPatch, n("detailsPatch"), observedName);
  }
  if (options.acceptSupersedeCandidate) {
    // A graph action: an edit in the same call would re-embed and version
    // the memory it marks as superseding (#2308).
    const edits = (
      [
        ["summary", options.summary],
        ["content", options.content],
        ["type", options.type],
        ["importance", options.importance],
        ["tags", options.tags],
        ["contextSummary", options.contextSummary],
        ["deliveryMode", options.deliveryMode],
        ["details", details],
        ["detailsPatch", detailsPatch],
        ["addTags", options.addTags],
        ["removeTags", options.removeTags],
        ["observedAt", observed],
      ] as const
    )
      .filter(([, value]) => isSet(value))
      .map(([key]) => n(key));
    if (edits.length > 0) {
      throw new Error(
        `${n("acceptSupersedeCandidate")} cannot be combined with field edits (${edits.join(", ")}); ` +
          `send the edit in a separate ${names === "options" ? "updateMemory" : "update_memory"} call.`,
      );
    }
  }
  return { details, detailsPatch, observed, expectedVersion };
}

/** A string's length as Python's `json.dumps(…, ensure_ascii=False)` writes it, quotes included. */
function pyJsonStringChars(text: string): number {
  let chars = 2;
  for (const point of text) {
    const code = point.codePointAt(0) as number;
    if (code === 0x22 || code === 0x5c || code === 0x08 || code === 0x09 || code === 0x0a || code === 0x0c || code === 0x0d) {
      chars += 2;
    } else {
      chars += code < 0x20 ? 6 : 1;
    }
  }
  return chars;
}

/** The characters of a parsed JSON value as Python's compact `json.dumps` writes it. */
function pyCompactJsonChars(value: unknown): number {
  if (value === null) return 4;
  switch (typeof value) {
    case "boolean":
      return value ? 4 : 5;
    case "number": {
      // What the wire carries for this number decides how the server reads
      // it: digits only are an int, anything else a float, which Python
      // writes back as its repr (`1e-05`, not `0.00001`).
      const sent = JSON.stringify(value);
      return /[.eE]/.test(sent) ? pyFloatRepr(value).length : sent.length;
    }
    case "string":
      return pyJsonStringChars(value);
    default:
      break;
  }
  if (Array.isArray(value)) {
    return value.reduce((n: number, item) => n + pyCompactJsonChars(item), 1 + Math.max(value.length, 1));
  }
  const entries = Object.entries(value as Record<string, unknown>);
  return entries.reduce(
    (n, [key, item]) => n + pyJsonStringChars(key) + 1 + pyCompactJsonChars(item),
    1 + Math.max(entries.length, 1),
  );
}

/**
 * Refuse a `setState` value longer than the server's cap, before any
 * request. The length is the server's measure (its `json_chars`: compact
 * JSON, `ensure_ascii=False`, in code points) of the value as this SDK
 * sends it. A value `JSON.stringify` cannot write is not measured: sending
 * it fails as before.
 *
 * @throws Error in the Python SDK's words.
 */
function validateStateValue(value: unknown): void {
  let sent: string | undefined;
  try {
    sent = JSON.stringify(value);
  } catch {
    return;
  }
  if (sent === undefined) return;
  const size = pyCompactJsonChars(JSON.parse(sent));
  if (size > STATE_VALUE_MAX_CHARS) {
    throw new Error(
      `value must be at most ${STATE_VALUE_MAX_CHARS} characters as compact JSON, got ${size}; ` +
        "store large data as a memory and keep its id in the state",
    );
  }
}

/** A row's `id` for de-duplication across pages, or `undefined` when it has none. */
function rowId(row: unknown): unknown {
  if (typeof row !== "object" || row === null) return undefined;
  const id = (row as Record<string, unknown>).id;
  return id === null ? undefined : id;
}

/**
 * Each page of a cursor-paged MCP list tool, in order (memory-cloud
 * v0.82.0+, #1743) — the Python SDK's `_iter_pages`, shared by
 * `listAgents` and `setup`'s context lookup.
 *
 * `fetchPage(undefined)` is the first call, which sends no cursor, so an
 * older server, which pages nothing and sends no `has_more`, answers in
 * one call; each later call is `fetchPage(cursor)` with the `next_cursor`
 * of the page before. The next page is fetched only when the caller asks
 * for it, so a `for await` that stops early sends no further request.
 *
 * @internal Not part of the package's API.
 * @param tool The MCP list tool; also the error's `operation`.
 * @throws KaguraResponseError labelled `tool` when `has_more` comes
 *   without a usable `next_cursor` or with one an earlier page already
 *   sent, or the list is not complete after 50 pages.
 */
export async function* iterPages<T extends object>(
  tool: string,
  fetchPage: (cursor: string | undefined) => Promise<T>,
): AsyncGenerator<T, void, undefined> {
  const seen = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < MAX_AUTO_PAGES; page++) {
    const result = await fetchPage(cursor);
    yield result;
    const next = result as { has_more?: unknown; next_cursor?: unknown };
    if (next.has_more !== true) return;
    if (typeof next.next_cursor !== "string" || next.next_cursor === "") {
      throw new KaguraResponseError(`${tool}: unexpected server response (has_more without a next_cursor)`, tool);
    }
    if (seen.has(next.next_cursor)) {
      throw new KaguraResponseError(
        `${tool}: unexpected server response (a page repeated an earlier next_cursor)`,
        tool,
      );
    }
    seen.add(next.next_cursor);
    cursor = next.next_cursor;
  }
  throw new KaguraResponseError(`${tool}: the list did not end within ${MAX_AUTO_PAGES} pages`, tool);
}

/**
 * Read a `recall_series` payload as the Python SDK's `MeasurementSeries`
 * model reads it; a missing `series` is `[]`, but a `null` one is drift.
 *
 * @throws KaguraResponseError in the Python SDK's words.
 */
function readMeasurementSeries(data: unknown): MeasurementSeries {
  const r = new ResponseReader("recall_series", "MeasurementSeries");
  const readBucket = (value: unknown, at: Loc): SeriesBucket | null => {
    const item = r.object(value, at, "SeriesBucket");
    if (item === null) return null;
    return {
      bucket: r.field(item, "bucket", datetimeText, { at }),
      value: r.field(item, "value", laxFloat, { at }),
      count: r.field(item, "count", laxInt, { at }),
    };
  };
  const obj = r.object(data);
  let series: MeasurementSeries | undefined;
  if (obj !== null) {
    series = {
      status: r.field(obj, "status", laxStr, { default: "success" }),
      metric: r.field(obj, "metric", laxStr),
      period: r.field(obj, "period", laxStr),
      agg: r.field(obj, "agg", laxStr),
      // Every bucket is an object once check() has passed.
      series: r.list(obj, "series", readBucket, { default: [] }) as SeriesBucket[],
      count: r.field(obj, "count", laxInt),
    };
  }
  r.check();
  return series!;
}

/**
 * Read a page of `list_measurement_metrics` / `list_measurements`: the
 * rows under `key`, then the paging fields. The rows and `has_more` are
 * required, so a reply without them throws instead of reading as a
 * complete list.
 *
 * @throws KaguraResponseError labelled `tool`, naming `model`.
 */
function readMeasurementPage<K extends string, T>(
  data: unknown,
  tool: string,
  model: string,
  key: K,
  readRow: (r: ResponseReader, value: unknown, at: Loc) => T | null,
): { status: string; count: number; has_more: boolean; next_cursor: string | null } & Record<K, T[]> {
  const r = new ResponseReader(tool, model);
  const obj = r.object(data);
  let page: Record<string, unknown> | undefined;
  if (obj !== null) {
    page = {
      status: r.field(obj, "status", laxStr, { default: "success" }),
      [key]: r.list(obj, key, (value, at) => readRow(r, value, at)),
      count: r.field(obj, "count", laxInt),
      has_more: r.field(obj, "has_more", laxBool),
      next_cursor: r.field(obj, "next_cursor", nullable(laxStr), { default: null }),
    };
  }
  r.check();
  // Every row is an object once check() has passed.
  return page as ReturnType<typeof readMeasurementPage<K, T>>;
}

function readMeasurementMetric(r: ResponseReader, value: unknown, at: Loc): MeasurementMetric | null {
  const item = r.object(value, at, "MeasurementMetric");
  if (item === null) return null;
  return {
    metric: r.field(item, "metric", laxStr, { at }),
    unit: r.field(item, "unit", nullable(laxStr), { at, default: null }),
    count: r.field(item, "count", laxInt, { at }),
    latest_value: r.field(item, "latest_value", laxFloat, { at }),
    latest_measured_at: r.field(item, "latest_measured_at", datetimeText, { at }),
  };
}

function readMeasurementObservation(r: ResponseReader, value: unknown, at: Loc): MeasurementObservation | null {
  const item = r.object(value, at, "MeasurementObservation");
  if (item === null) return null;
  return {
    id: r.field(item, "id", laxStr, { at }),
    metric: r.field(item, "metric", laxStr, { at }),
    value: r.field(item, "value", laxFloat, { at }),
    unit: r.field(item, "unit", nullable(laxStr), { at, default: null }),
    measured_at: r.field(item, "measured_at", datetimeText, { at }),
    memory_id: r.field(item, "memory_id", nullable(laxStr), { at, default: null }),
  };
}

/**
 * The arguments both measurement lists take, each only when set. The
 * server is the authority on their values.
 */
function measurementListArgs(
  options: ListMeasurementMetricsOptions | ListMeasurementsOptions,
): Record<string, unknown> {
  const args: Record<string, unknown> = {};
  if (isSet(options.tags)) {
    args.tags = strList("tags", options.tags);
  }
  if (isSet(options.tagsMatch)) {
    args.tags_match = options.tagsMatch;
  }
  if (isSet(options.sourceRef)) {
    args.source_ref = options.sourceRef;
  }
  if (isSet(options.cursor)) {
    args.cursor = options.cursor;
  }
  if (isSet(options.limit)) {
    args.limit = options.limit;
  }
  return args;
}

/**
 * Refuse one `listMemories` bbox bound the server would only answer with
 * a 422 — the Python SDK's `validate_coordinate`, with its sentences and
 * the option's TypeScript name. A string is refused rather than coerced,
 * as the server refuses it.
 */
function validateBound(label: string, value: unknown, limit: number): void {
  if (typeof value !== "number") {
    throw new Error(
      `${label} must be a number, got ${pyTypeName(value)} (${pyRepr(value)}). ` +
        "The server rejects string-typed coordinates.",
    );
  }
  // Written as a containment: NaN fails it, where `v < -limit || v > limit`
  // would let NaN through.
  if (!(value >= -limit && value <= limit)) {
    throw new Error(`${label} must be between -${limit} and ${limit}, got ${pyRepr(value)}`);
  }
}

/** recall's `verbosity` values, the server's `RECALL_VERBOSITIES` ("minimal" v0.202.0+). */
const RECALL_VERBOSITIES: readonly RecallVerbosity[] = ["compact", "minimal", "full"];

// ---------------------------------------------------------------------------
// Session tools (#86): local checks mirroring the server's own bounds
// ---------------------------------------------------------------------------

/** `bootstrap` lanes (server `COMPONENTS`). */
const BOOTSTRAP_COMPONENTS: readonly BootstrapComponentName[] = ["pinned", "upcoming", "changes"];
const BOOTSTRAP_FORMATS: readonly BootstrapFormat[] = ["full", "index"];
/** `bootstrap`'s own `max_chars` floor (server `BOOTSTRAP_INDEX_MIN_CHARS`, v0.115.0+); `format: "full"` keeps 10,000. */
const BOOTSTRAP_MIN_CHARS = 2_000;
/**
 * `remember_batch` items (server `MAX_BATCH_ITEMS`). The batch-level keys an
 * item may carry (server `_BATCH_LEVEL`: `dedupe`, `tags_normalize`,
 * `verbose`) are not checked here: memory-cloud v0.156.0+ (#2753) decides on
 * them with a type-strict rule after `remember`'s string coercion, which a
 * local copy would drift from.
 */
const BATCH_MAX_ITEMS = 50;
/** `forget({ memoryIds })` ids per call (server `FORGET_MAX_IDS`). */
const FORGET_MAX_IDS = 50;
/** `describe_tools` names / `guide` topics per call (server `MAX_NAMES` / `MAX_TOPICS`). */
const DESCRIBE_MAX_NAMES = 20;
const GUIDE_MAX_TOPICS = 20;

/**
 * A list-of-strings option, copied, or the Python SDK's `_str_list` error
 * naming it. A bare string is refused rather than iterated: spreading
 * `"created"` would send its characters as the list.
 */
function strList(name: string, values: unknown): string[] {
  if (!Array.isArray(values)) {
    throw new Error(`${name} must be a list of strings, not ${pyTypeName(values)}`);
  }
  values.forEach((value: unknown, index) => {
    if (typeof value !== "string") {
      throw new Error(`${name}[${index}] must be a str, got ${pyTypeName(value)}`);
    }
  });
  return [...(values as string[])];
}

/** A list-of-names option the server would refuse past `limit` entries. */
function checkedNames(name: string, values: unknown, limit: number): string[] {
  const names = strList(name, values);
  if (names.length > limit) {
    throw new Error(`${name} holds at most ${limit} names, got ${names.length}`);
  }
  return names;
}

/**
 * The marker {@link pythonOptionNames} sets on a method's options.
 *
 * @internal Not exported from the package entry point.
 */
const PYTHON_OPTION_NAMES: unique symbol = Symbol("kagura.pythonOptionNames");

/**
 * `options`, marked so that the method's local refusals name its options
 * as the Python SDK names them (`max_chars`, `memory_ids`, `observed_at`,
 * `add_tags`: {@link ArgNames} `"wire"`) rather than in camelCase —
 * `bootstrap`, `forget`, `remember` and `updateMemory`. The CLI passes its
 * options through this, so its `Error:` lines are the Python CLI's while
 * the checks, and their order, stay the client's own, run once.
 *
 * @internal Not exported from the package entry point.
 */
export function pythonOptionNames<T extends object>(options: T): T {
  return { ...options, [PYTHON_OPTION_NAMES]: true };
}

/** How a method's local refusals name its options: `"wire"` (snake_case) under {@link pythonOptionNames}. */
function argNamesOf(options: object): ArgNames {
  return (options as { [PYTHON_OPTION_NAMES]?: true })[PYTHON_OPTION_NAMES] ? "wire" : "options";
}

/** An option's name for a local refusal: as given, or snake_case under {@link pythonOptionNames}. */
function optionLabel(options: object, camel: string): string {
  return argName(argNamesOf(options), camel);
}

/**
 * Refuse a `forget({ memoryIds })` list the server would refuse, before any
 * request: not 1-50 ids, an id that is not a UUID, or the same id twice,
 * compared as the server compares them — as UUIDs, so two spellings of one
 * id (case, braces) are the same id. Each id is read as Python's
 * `uuid.UUID` reads it ({@link uuidOrNone}), so one padded with whitespace
 * is refused, as the Python SDK refuses it. The ids go out as given.
 *
 * @param name The option's name in the message.
 */
function checkedMemoryIds(memoryIds: unknown, name: string): string[] {
  const ids = strList(name, memoryIds);
  if (ids.length < 1 || ids.length > FORGET_MAX_IDS) {
    throw new Error(`${name} must hold 1 to ${FORGET_MAX_IDS} ids, got ${ids.length}`);
  }
  const seen = new Set<string>();
  ids.forEach((value, index) => {
    const parsed = uuidOrNone(value);
    if (parsed === null) throw new Error(`${name}[${index}] is not a memory UUID`);
    if (seen.has(parsed)) throw new Error(`${name} lists ${parsed} more than once`);
    seen.add(parsed);
  });
  return ids;
}

/** `bootstrap`'s `include`, checked: a non-empty list of known lane names. */
function checkedBootstrapInclude(include: unknown): string[] {
  const lanes = strList("include", include);
  if (lanes.length === 0 || lanes.some((name) => !(BOOTSTRAP_COMPONENTS as readonly string[]).includes(name))) {
    throw new Error(`include must be a non-empty subset of ${BOOTSTRAP_COMPONENTS.join(", ")}`);
  }
  return lanes;
}


/**
 * Refuse a `rememberBatch` `items` list before any request — the Python
 * SDK's `_checked_batch_items`, with its messages. Per-item rules the
 * server reports per item (a missing `summary`, an unknown key, a
 * batch-level `dedupe` / `tags_normalize` / `verbose` it does not accept)
 * stay the server's. Refused here: not 1-50 items, an item that is no
 * object, an item `context_id` other than the batch's, and the tag cap
 * {@link KaguraClient.remember} also checks.
 */
function checkedBatchItems(items: unknown, contextId: string): Record<string, unknown>[] {
  if (!Array.isArray(items)) {
    throw new Error(`items must be a list of dicts, got ${pyTypeName(items)}`);
  }
  if (items.length < 1 || items.length > BATCH_MAX_ITEMS) {
    throw new Error(`items must hold 1 to ${BATCH_MAX_ITEMS} items, got ${items.length}`);
  }
  items.forEach((item: unknown, index) => {
    if (!isRecord(item)) {
      throw new Error(`items[${index}] must be a dict, got ${pyTypeName(item)}`);
    }
    if (Object.prototype.hasOwnProperty.call(item, "context_id") && item.context_id !== contextId) {
      throw new Error(
        `items[${index}] carries another context_id: the batch's context_id applies to every item`,
      );
    }
    if (Array.isArray(item.tags)) {
      try {
        validateMemoryTags(item.tags);
      } catch (e) {
        throw new Error(`items[${index}]: ${excMessage(e)}`);
      }
    }
  });
  return [...(items as Record<string, unknown>[])];
}

/** Python's `_opt_int`: an integer, or `null` for anything else (a boolean included). */
function optInt(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/**
 * The error for `rollback_session`'s `partial_rollback` envelope — the
 * Python SDK's `_partial_session_rollback_error`.
 *
 * Not {@link KaguraClient.raiseForMcpError}'s `partial_rollback`: that one
 * reads a Sleep run's `rollback_summary`, which this envelope lacks (the
 * server sends `summary` and `totals`). The partial rollback is already
 * committed, so a field the SDK cannot read is `null` rather than a second
 * error that would hide it.
 */
/** `value` as sent when `model` reads it, else `null` (absent, `null` or unreadable). */
function readableOrNull<T>(value: unknown, model: Model): T | null {
  if (value === undefined || value === null) return null;
  try {
    readModel(value, model, "rollback_session");
    return value as T;
  } catch (drift) {
    if (!(drift instanceof KaguraResponseError)) throw drift;
    return null;
  }
}

function partialSessionRollbackError(result: ToolResult): KaguraPartialSessionRollbackError {
  const message = Object.prototype.hasOwnProperty.call(result, "message") ? pyStr(result.message) : "Unknown error";
  const err = new KaguraPartialSessionRollbackError(`rollback_session failed (partial_rollback): ${message}`, {
    sessionSummary: readableOrNull<SessionRollbackSummary>(result.summary, SESSION_ROLLBACK_SUMMARY),
    totals: isRecord(result.totals) ? result.totals : null,
    rollbackId: optInt(result.rollback_id),
    remaining: optInt(result.remaining),
    blocked: readableOrNull<SessionRollbackBlocked>(result.blocked, SESSION_ROLLBACK_BLOCKED),
  });
  return annotateServerError(err, "partial_rollback", mcpEnvelopeFields(result));
}

/**
 * `list_contexts`' largest page (server `_LIST_CONTEXTS_MAX_LIMIT`).
 *
 * @internal Shared with the CLI's `context list --limit` range, as the
 *   Python CLI imports `_LIST_CONTEXTS_MAX_LIMIT`; not a package export.
 */
export const LIST_CONTEXTS_MAX_LIMIT = 200;
/**
 * `list_contexts`' largest `include_details` page without a `name_contains`
 * filter (server `_LIST_CONTEXTS_DETAILS_MAX_LIMIT`); a larger one is
 * refused with `validation_error`, not clamped.
 *
 * @internal Shared with the CLI's `context list` usage error, as the
 *   Python CLI imports `_LIST_CONTEXTS_DETAILS_MAX_LIMIT`; not a package
 *   export.
 */
export const LIST_CONTEXTS_DETAILS_MAX_LIMIT = 20;
/** `get_state`'s largest list-mode page (server `STATE_LIST_MAX_LIMIT`). */
const STATE_LIST_MAX_LIMIT = 200;

/**
 * `list_contexts`' `name_contains` as the server reads it — the Python
 * SDK's `_normalize_name_contains`: a string is stripped as Python strips
 * it and a blank one is no filter (`undefined`); `null` is unset; any
 * other value is returned as is, for the server to refuse.
 *
 * @internal Shared with the CLI's `context list`, so the 20-row cap judges
 *   `--name-contains` by the same rule as `listContexts`.
 */
export function normalizeNameContains(value: string | undefined): string | undefined;
export function normalizeNameContains(value: unknown): unknown;
export function normalizeNameContains(value: unknown): unknown {
  if (typeof value === "string") {
    const stripped = pyStrip(value);
    return stripped === "" ? undefined : stripped;
  }
  return value === null ? undefined : value;
}

/**
 * Whether memory-cloud refuses this `list_contexts` page (v0.82.0+, #1743)
 * — the Python SDK's `_details_page_over_cap`: with `include_details` and
 * no filter, more than 20 contexts.
 *
 * @param nameContains The filter as {@link normalizeNameContains} returned
 *   it: only a string is a filter (a blank one is already `undefined`).
 * @internal Shared with the CLI's `context list`, which names its own
 *   flags in the usage error.
 */
export function detailsPageOverCap(
  includeDetails: boolean | undefined,
  nameContains: unknown,
  limit: number | undefined,
): boolean {
  return (
    Boolean(includeDetails) &&
    typeof nameContains !== "string" &&
    limit !== undefined &&
    limit > LIST_CONTEXTS_DETAILS_MAX_LIMIT
  );
}

/**
 * Low-level client for Kagura Memory Cloud MCP tools.
 *
 * All methods may throw KaguraAuthError (authentication failed — also an
 * OAuth token that lacks the scope a tool needs, HTTP 403
 * `insufficient_scope`, memory-cloud v0.79.0+, whose message names the
 * scope), KaguraConnectionError (connection failed; its subclass
 * KaguraServiceUnavailableError for an HTTP 503, with `retryAfter` and
 * `reason`), or KaguraRateLimitError.
 *
 * MCP tool methods additionally translate the server's structured domain
 * errors (`{"status": "error", ...}`) into exceptions rather than
 * returning them as data: a missing context/memory/report throws
 * {@link KaguraNotFoundError}, a plan, quota or capacity refusal its typed
 * error ({@link KaguraFeatureNotAvailableError}, {@link KaguraQuotaError},
 * {@link KaguraCapacityLockedError}), any other domain error throws
 * {@link KaguraError}. Every one keeps the envelope's `error` as `code` and
 * its other fields in `details`; branch on `code`, never on the message.
 * Use try/catch rather than inspecting `result.status`.
 *
 * Authentication resolution order when `apiKey` is omitted:
 * 1. `KAGURA_API_KEY` env var (CI / service accounts always win).
 * 2. The OAuth profile from `~/.kagura/credentials.json`, selected by
 *    `options.profile` or `KAGURA_PROFILE`, falling back to the file's
 *    `default_profile`.
 * 3. `.kagura.json` (cwd or `~/`) plus its own env fallback.
 *
 * Each credential goes to `mcpUrl` when given, else to a URL from its own
 * source (see {@link KaguraClientOptions.mcpUrl}).
 */
export class KaguraClient {
  readonly mcpUrl: string;
  readonly timeoutMs: number;

  private readonly baseUrl: string;
  private readonly auth: AuthProvider;
  private readonly fetchImpl: typeof globalThis.fetch;
  /** {@link KaguraClientOptions.warn}. */
  private readonly warn: (message: string) => void;
  private sessionId: string | null = null;
  /** The in-flight `initialize`, shared by every caller (see initializeSession). */
  private sessionOpening: Promise<string> | null = null;
  /** Bumped by close(), so a handshake it interrupted cannot re-adopt its session. */
  private sessionEpoch = 0;
  private requestIdCounter = 1;
  /**
   * Context id (lower case) → name, for the `listTags` drill-down (#47):
   * the name its REST route sends from server v0.77.0, else the one a
   * one-tag `list_tags` lookup or a plain `listTags` returned. Safe to
   * keep: the server has no way to rename a context (`update_context`
   * cannot change `name`).
   */
  private readonly contextNames = new Map<string, string>();

  constructor(options: KaguraClientOptions = {}) {
    const resolved = resolveAuth({
      apiKey: options.apiKey ?? null,
      mcpUrl: options.mcpUrl ?? null,
      profile: options.profile ?? null,
      env: options.env,
      home: options.home,
    });

    const strippedUrl = resolved.mcpUrl.replace(/\/+$/, "");
    validateHttpsUrl(strippedUrl, "MCP URL");

    this.mcpUrl = strippedUrl;
    this.baseUrl = baseUrlFromMcp(strippedUrl);
    this.timeoutMs = options.timeoutMs ?? 30_000;
    // Chosen now, called as a plain function: a browser's fetch throws
    // "Illegal invocation" when the client is its receiver (#142).
    const fetchFn = options.fetch ?? globalThis.fetch;
    this.fetchImpl = (input, init) => fetchFn(input, init);
    // Looked up per warning, so a console.warn replaced later still gets it.
    this.warn = options.warn ?? ((message) => console.warn(message));

    if (resolved.kind === "static") {
      // Long-lived API key path: bake the bearer header once.
      const header = `Bearer ${resolved.apiKey}`;
      this.auth = { getAuthHeader: async () => header };
    } else {
      // OAuth path: the provider injects a fresh bearer header per request
      // and coordinates refresh through the shared credentials state.
      this.auth = resolved.oauth;
    }
  }

  /** Get next JSON-RPC request ID. */
  private nextRequestId(): number {
    return this.requestIdCounter++;
  }

  private async post(
    url: string,
    body: unknown,
    extraHeaders: Record<string, string> = {},
  ): Promise<Response> {
    const headers: Record<string, string> = {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: await this.auth.getAuthHeader(),
      "user-agent": `kagura-memory-sdk/${SDK_VERSION}`,
      ...extraHeaders,
    };
    try {
      return await this.fetchImpl(url, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new KaguraConnectionError(`Connection failed: ${excMessage(e)}`, { cause: e });
    }
  }

  /**
   * Initialize the MCP session if not already initialized, and return its id.
   *
   * Single-flight: calls that find no session at the same time (on first
   * use, or after all hitting one expired session) share one `initialize`
   * instead of each opening, and orphaning, a session of their own.
   *
   * Callers send the id returned here rather than re-reading `sessionId`:
   * a concurrent expired-session 404 can clear the field in the tick the
   * `await` yields, which would send the request with no session at all.
   */
  private async initializeSession(): Promise<string> {
    if (this.sessionId) {
      return this.sessionId;
    }
    // Dropped once settled, so a failed handshake is retried by the next
    // call rather than replayed to it.
    if (!this.sessionOpening) {
      const opening = this.openSession().finally(() => {
        // close() may have dropped this handshake and a newer one started.
        if (this.sessionOpening === opening) {
          this.sessionOpening = null;
        }
      });
      this.sessionOpening = opening;
    }
    return this.sessionOpening;
  }

  /**
   * Run the `initialize` handshake and keep the session id it returns —
   * unless close() ran meanwhile, in which case the id serves only the
   * calls already waiting on it.
   */
  private async openSession(): Promise<string> {
    const epoch = this.sessionEpoch;
    const body = {
      jsonrpc: "2.0",
      id: this.nextRequestId(),
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "kagura-memory-sdk", version: SDK_VERSION },
      },
    };

    const response = await this.post(this.mcpUrl, body);
    if (!response.ok) {
      throwForKaguraStatus(response.status, response.headers, await this.safeText(response));
    }

    const sessionId = response.headers.get("mcp-session-id");
    if (!sessionId) {
      throw new KaguraConnectionError("No session ID returned from server");
    }
    if (epoch === this.sessionEpoch) {
      this.sessionId = sessionId;
    }
    return sessionId;
  }

  private async safeText(response: Response): Promise<string> {
    try {
      return await response.text();
    } catch {
      return "";
    }
  }

  /**
   * Make a JSON-RPC 2.0 request to the MCP server.
   *
   * MCP Streamable HTTP answers a request naming a session the server has
   * dropped (idle hour, restart) with a 404 and requires a new `initialize`;
   * without recovery a long-lived client would fail every call from then on
   * (#39). The session is re-opened and the request retried exactly once.
   * The server rejects it before dispatch, which makes that retry safe even
   * for a non-idempotent `tools/call`. (As deployed, server v0.75.0
   * re-adopts an unknown session id instead, so against it this never
   * fires.)
   *
   * A `result` that is not an object reads as `{}`; {@link jsonRpcResult}
   * returns it as sent.
   */
  private async makeJsonRpcRequest(
    method: string,
    params: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    const result = await this.jsonRpcResult(method, params);
    return typeof result === "object" && result !== null
      ? (result as Record<string, unknown>)
      : {};
  }

  /**
   * {@link makeJsonRpcRequest}'s request, its `result` as sent — Python's
   * `data.get("result", {})`: `{}` when the reply has none, else the value
   * itself, a `null` or a list included, for a caller that reads it as
   * Python's model does.
   */
  private async jsonRpcResult(method: string, params: Record<string, unknown>): Promise<unknown> {
    const sessionId = await this.initializeSession();

    const body = {
      jsonrpc: "2.0",
      id: this.nextRequestId(),
      method,
      params,
    };

    let response = await this.post(this.mcpUrl, body, mcpSessionHeader(sessionId));
    let text = await this.safeText(response);
    let errorBody = new ErrorBody(text);
    if (mcpSessionExpired(response.status, errorBody, sessionId)) {
      // Forget the session only while it is still the stale one: a
      // concurrent call may already have re-opened it, and that one stays.
      if (this.sessionId === sessionId) {
        this.sessionId = null;
      }
      const retrySessionId = await this.initializeSession();
      response = await this.post(this.mcpUrl, body, mcpSessionHeader(retrySessionId));
      text = await this.safeText(response);
      errorBody = new ErrorBody(text);
      if (mcpSessionExpired(response.status, errorBody, retrySessionId)) {
        const detail = errorBody.detail;
        const err = new KaguraConnectionError(
          "MCP session expired; the client re-initialized once and the retry still got " +
            (detail ? `HTTP 404: ${detail}` : "HTTP 404"),
        );
        const fields = errorBody.fields;
        throw fields === null ? err : annotateServerError(err, fields[0], fields[1]);
      }
    }
    if (!response.ok) {
      throwForKaguraStatus(response.status, response.headers, errorBody);
    }

    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch (e) {
      throw new KaguraConnectionError(`Invalid response format: ${excMessage(e)}`, { cause: e });
    }
    // Python's `response.json() or {}`: a `null` (or another falsy) body is no result.
    const empty = !parsed || (Array.isArray(parsed) && parsed.length === 0);
    const data = (empty ? {} : parsed) as Record<string, unknown>;
    if (typeof data === "object" && data !== null && "error" in data) {
      // Python: f"MCP error: {error.get('message', error)}" -- str() of
      // whatever the server sent, a present null included.
      const error = data.error;
      const message =
        typeof error === "object" && error !== null && Object.prototype.hasOwnProperty.call(error, "message")
          ? (error as Record<string, unknown>).message
          : error;
      // Streamable HTTP answers a JSON-RPC error in a 200 too: memory-cloud
      // sends a tools/call whose plumbing failed that way, its `data` in
      // the tool-error vocabulary (`error`, `help`, `cause`,
      // `correlation_id`, `retryable`, `outcome`). The class stays
      // Python's, KaguraConnectionError; only a JSON-RPC error object's
      // `data` is read for `code` / `details`.
      const err = new KaguraConnectionError(`MCP error: ${pyStr(message)}`);
      const fields = isRecord(error) ? serverErrorFieldsOf(data) : null;
      throw fields === null ? err : annotateServerError(err, fields[0], fields[1]);
    }

    return typeof data === "object" && data !== null && Object.prototype.hasOwnProperty.call(data, "result")
      ? data.result
      : {};
  }

  /**
   * GET a REST endpoint and parse the JSON body.
   *
   * An array param is sent as one repeated key per item (`?k=a&k=b`), which
   * is how FastAPI reads a `list[str]` query; joined, `a,b` is one value.
   *
   * Without `mcpTool`, every non-2xx goes through the standard status
   * mapping (a 404 is a {@link KaguraConnectionError}). With it, a 404 and a
   * 422 get the classes and messages the MCP path gives that tool's
   * not-found code (`mcpTool.notFoundCode`, e.g. `list_tags`'s
   * `context_not_found`) and `invalid_argument` errors, so a method that
   * moved from MCP to REST throws what it always threw, with that code.
   */
  private async restGet<T>(
    path: string,
    params?: Record<string, unknown>,
    mcpTool?: { operation: string; notFoundCode: string },
  ): Promise<T> {
    let url = `${this.baseUrl}${path}`;
    if (params) {
      const query = new URLSearchParams();
      for (const [key, value] of Object.entries(params)) {
        if (Array.isArray(value)) {
          for (const item of value) {
            query.append(key, String(item));
          }
        } else if (value !== undefined && value !== null) {
          query.set(key, String(value));
        }
      }
      const qs = query.toString();
      if (qs) {
        url += `?${qs}`;
      }
    }

    // Before the try, as post() and restBase do: a refresh that fails is
    // the KaguraAuthExpiredError it is, not a connection failure (#69).
    const authorization = await this.auth.getAuthHeader();
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: {
          authorization,
          "user-agent": `kagura-memory-sdk/${SDK_VERSION}`,
        },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new KaguraConnectionError(`Connection failed: ${excMessage(e)}`, { cause: e });
    }

    const text = await this.safeText(response);
    if (!response.ok) {
      const errorBody = new ErrorBody(text);
      if (mcpTool !== undefined) {
        const { operation, notFoundCode } = mcpTool;
        const detail = errorBody.detail;
        let mapped: KaguraError | null = null;
        if (response.status === 404) {
          mapped = new KaguraNotFoundError(`${operation}: ${detail || "Not found"}`, {
            code: notFoundCode,
          });
        } else if (response.status === 422) {
          mapped = new KaguraError(`${operation} failed (invalid_argument): ${detail || "HTTP 422"}`, {
            code: "invalid_argument",
          });
        }
        if (mapped !== null) {
          // `code` stays the MCP tool's; the REST body's fields are what
          // the server sent with it (Python's `_rest_get_json`).
          const fields = errorBody.fields;
          throw fields === null ? mapped : annotateServerError(mapped, fields[0], fields[1]);
        }
      }
      throwForKaguraStatus(response.status, response.headers, errorBody);
    }
    // Read as Python's `response.json()` reads it (#69), so a body it
    // refuses reads in its words; its RecursionError is no ValueError, so
    // Python lets it through, and so does this.
    try {
      return parseJsonLossless(text) as T;
    } catch (e) {
      if (e instanceof JsonNestingError) throw e;
      throw new KaguraConnectionError(`Invalid response format: ${excMessage(e)}`, { cause: e });
    }
  }

  /**
   * {@link restGet}, then the body checked against the Python SDK's model
   * for it, as its `_rest_get` parses it (python-sdk #277): a 2xx body the
   * model refuses throws {@link KaguraResponseError} with `operation`
   * (`KaguraClient.<method>`) and the failing fields, never their values.
   * The body is returned as the server sent it: checked, not converted.
   */
  private async restGetChecked<T>(
    path: string,
    model: Model,
    operation: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const body = await this.restGet<unknown>(path, params);
    readModel(body, model, operation);
    return body as T;
  }

  /**
   * A `store-turns` REST call (memory-cloud v0.193.0+, #3091): `GET`, or
   * `PUT` with a JSON body, the 2xx body checked against {@link STORE_TURNS}
   * and returned as sent. A refusal is typed as the REST clients type it
   * ({@link storeTurnsRestError}), not as {@link restGet}'s plain mapping.
   */
  private async storeTurnsRequest(
    method: "GET" | "PUT",
    contextId: string,
    operation: string,
    json?: Record<string, unknown>,
  ): Promise<StoreTurns> {
    const url = `${this.baseUrl}/api/v1/contexts/${contextSegment(contextId)}/store-turns`;
    const authorization = await this.auth.getAuthHeader();
    const headers: Record<string, string> = {
      authorization,
      "user-agent": `kagura-memory-sdk/${SDK_VERSION}`,
    };
    if (json !== undefined) {
      headers["content-type"] = "application/json";
    }
    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method,
        headers,
        ...(json !== undefined ? { body: JSON.stringify(json) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new KaguraConnectionError(`Connection failed: ${excMessage(e)}`, { cause: e });
    }
    const text = await this.safeText(response);
    if (!response.ok) {
      const errorBody = new ErrorBody(text);
      const mapped = storeTurnsRestError(response.status, response.headers, errorBody);
      if (mapped !== null) {
        throw mapped;
      }
      throwForKaguraStatus(response.status, response.headers, errorBody);
    }
    let body: unknown;
    try {
      body = parseJsonLossless(text);
    } catch (e) {
      if (e instanceof JsonNestingError) throw e;
      throw new KaguraConnectionError(`Invalid response format: ${excMessage(e)}`, { cause: e });
    }
    readModel(body, STORE_TURNS, operation);
    return body as StoreTurns;
  }

  /**
   * Call an MCP tool via JSON-RPC and parse `content[0].text` as JSON.
   *
   * @throws KaguraResponseError when the text is JSON but not an object
   *   (`null`, a list, a scalar): no tool replies with one, and every
   *   caller reads fields of the reply. The Python SDK fails there with an
   *   `AttributeError` (#66).
   */
  private async callTool(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult> {
    const result = await this.makeJsonRpcRequest("tools/call", {
      name: toolName,
      arguments: args,
    });

    const content = result.content;
    if (Array.isArray(content) && content.length > 0) {
      // An item with no text reads as `{}`, as one with a non-string text does.
      const first = content[0] as { text?: unknown } | null;
      const text = typeof first?.text === "string" ? first.text : "{}";
      let parsed: unknown;
      try {
        parsed = toolName === "get_sleep_report" || toolName === "rollback_sleep_run"
          ? parseJsonLossless(text) : JSON.parse(text);
      } catch (e) {
        throw new KaguraConnectionError(`Invalid response format: ${excMessage(e)}`, {
          cause: e,
        });
      }
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        throw responseShapeError(
          toolName,
          `tool reply: expected a JSON object, got ${pyTypeName(parsed)}`,
        );
      }
      return parsed as ToolResult;
    }
    return {};
  }

  /**
   * Call an MCP tool and translate domain errors into exceptions.
   *
   * A server `{"status": "error", ...}` response throws
   * KaguraNotFoundError / KaguraError instead of being returned as data.
   */
  private async callToolChecked(
    toolName: string,
    args: Record<string, unknown>,
  ): Promise<ToolResult> {
    const result = await this.callTool(toolName, args);
    KaguraClient.raiseForMcpError(result, toolName);
    return result;
  }

  /**
   * Call any MCP tool by name — the escape hatch for tools this SDK has no
   * typed wrapper for yet (#28).
   *
   * Everything above is a typed wrapper over a specific tool, and that is
   * still the surface to prefer: wrappers validate arguments locally, map
   * camelCase to the wire's snake_case, and give you a return type. But
   * `callTool` is private, so before this existed one forgotten wrapper left
   * a tool completely unreachable — a caller had to vendor a patched SDK or
   * hand-roll JSON-RPC. `secret_*` was exactly that case.
   *
   * Args are passed through **verbatim**, so they must already be in wire
   * form (`context_id`, not `contextId`), and the result is an untyped
   * `ToolResult`.
   *
   * Domain errors are still translated, so a server `{"status": "error"}`
   * throws rather than coming back as data — but only error codes the SDK
   * recognizes get a specific class. A code from a tool with no wrapper
   * (`secret_not_found`, say) lands on the generic {@link KaguraError}, so
   * branch on its `code` (the envelope's `error`) or add the code to
   * `raiseForMcpError` when you confirm it against the server. Plan, quota
   * and capacity refusals are the exception: a v0.75.0+ server tags them
   * with a `gate`, so they get {@link KaguraFeatureNotAvailableError} /
   * {@link KaguraQuotaError} / {@link KaguraCapacityLockedError} from any tool.
   *
   * Use `getToolDefinitions()` to discover what the connected server offers.
   *
   * @throws Error if `toolName` is empty or whitespace.
   */
  async callRawTool(toolName: string, args: Record<string, unknown> = {}): Promise<ToolResult> {
    if (typeof toolName !== "string" || !toolName.trim()) {
      throw new Error("toolName must be a non-empty string");
    }
    return this.callToolChecked(toolName, args);
  }

  /**
   * Translate an MCP tool's structured error response to an SDK error.
   *
   * The server's MCP tools return `{"status": "error", "error": <code>,
   * "message": <str>, ...}` for domain errors the JSON-RPC transport
   * cannot represent. HTTP-level errors are handled by the request layer.
   *
   * Classes are keyed on the code and the envelope's own fields, never on
   * the message, whose wording the server has changed before. Plan and
   * quota refusals go by the envelope's `gate` first (server v0.75.0+),
   * then by the code; their message stays the generic one, so matching on
   * it keeps working. A quota's `retry_after_seconds` (the resource
   * events-per-hour quota on `ingest_events`) becomes its `retryAfter`.
   * The in-band daily MCP call cap, `rate_limit_exceeded`, is a
   * {@link KaguraQuotaError} too: `quotaType` `api_mcp_daily`, `current` /
   * `limit` from its `used_today` / `daily_limit`, and `resetsAt` the next
   * UTC midnight, when the cap resets. The Free capacity lock
   * (`capacity_locked`, memory-cloud v0.99.0+) is
   * {@link KaguraCapacityLockedError}. Every other code is a plain
   * {@link KaguraError} — `payload_too_large` among them (a memory over
   * 1 MB, v0.108.0+, with `limit` / `actual` in `details`).
   *
   * Every error keeps the envelope: `code` is its `error` (`undefined` for
   * an envelope without one, whose message still says `failed (unknown)`)
   * and `details` everything but `status` / `error` / `message` — `help` and, on a server
   * failure, `cause`, `correlation_id`, `retryable` and for a write
   * `outcome` (all v0.78.0+, #1684), which {@link KaguraError} reads as
   * getters.
   */
  private static raiseForMcpError(result: ToolResult, operation: string): void {
    if (result.status !== "error") {
      return;
    }
    // Python: result.get(key, default), then str() of it -- a present null
    // is "None", a number or an object its repr.
    const has = (key: string) => Object.prototype.hasOwnProperty.call(result, key);
    // An envelope without `error` names no code: the message says
    // `(unknown)`, as before, but `code` stays undefined.
    const code = has("error") ? pyStr(result.error) : undefined;
    const message = has("message") ? pyStr(result.message) : "Unknown error";
    throw annotateServerError(
      KaguraClient.mcpError(result, code, message, operation),
      code,
      mcpEnvelopeFields(result),
    );
  }

  /** The error {@link raiseForMcpError} throws, before it keeps the envelope on it. */
  private static mcpError(
    result: ToolResult,
    code: string | undefined,
    message: string,
    operation: string,
  ): KaguraError {
    if (
      code === "report_not_found" ||
      code === "context_not_found" ||
      code === "memory_not_found" ||
      code === "agent_not_found" ||
      code === "binding_not_found" ||
      code === "session_not_found"
    ) {
      return new KaguraNotFoundError(`${operation}: ${message}`);
    }
    const failure = `${operation} failed (${code ?? "unknown"}): ${message}`;
    if (code === "partial_rollback") {
      const reportId = typeof result.report_id === "string" ? result.report_id : null;
      let summary: RollbackSummary;
      try {
        summary = readRollbackSummary(result.rollback_summary, operation);
      } catch (drift) {
        if (!(drift instanceof KaguraResponseError)) throw drift;
        // The partial reversal is already committed; a summary the SDK
        // cannot read must not hide that (Python's #256).
        return new KaguraPartialRollbackError(`${failure} (rollback_summary could not be read)`, reportId, {}, {
          cause: drift,
        });
      }
      return new KaguraPartialRollbackError(failure, reportId, summary);
    }
    const conflict = versionConflictError(code, failure, result);
    if (conflict !== null) {
      return conflict;
    }
    if (code === "conflict" && result.reason === "store_turns_off") {
      // memory-cloud v0.195.0 (#3104): a `conversation` write to a context
      // that does not store turns; nothing stored.
      return new KaguraStoreTurnsOffError(failure);
    }
    const gated = gateError(
      result,
      code ?? null,
      MCP_GATE_CODES,
      failure,
      null,
      mcpEnvelopeFields(result),
    );
    if (gated !== null) {
      return gated;
    }
    if (code === "permission_denied") {
      return new KaguraPermissionError(
        failure,
        typeof result.required_role === "string" ? result.required_role : null,
      );
    }
    return new KaguraError(failure);
  }

  /**
   * Store a memory. Returns the API response with `memory_id`, `scope`,
   * `version` (v0.113.0+) and the context fields, or with `dedupe:
   * "check"` possibly the `duplicate_candidate` reply instead, with nothing
   * written: check `status`. See {@link RememberResult}. From memory-cloud
   * v0.142.0 (#2615) a success may carry `plan_headroom`, the plan
   * dimensions at 80 % or more of their limit: a write shows an entry at
   * most once an hour per workspace, dimension and level. It is read
   * fail-open, as on {@link bootstrap}: an entry `PlanHeadroomNotice`
   * cannot read is dropped, and the key is left out when none reads (the
   * Python SDK returns this reply as an unchecked dict, so it keeps a
   * malformed notice as sent). The rest of the reply is returned as sent,
   * unchecked.
   *
   * `toolTrigger`, `observedAt`, `tagsNormalize`, `dedupe` and `verbose`
   * are sent only when set, so a server that predates one never sees it.
   * From memory-cloud v0.82.0 a server refuses an argument it does not
   * declare ({@link KaguraError}, code `invalid_argument`); one before
   * v0.82.0 ignores it.
   *
   * With `observations` and `idempotencyKey` (memory-cloud v0.225.0+,
   * memory-cloud#3345) the memory and its numbers are one write, all or
   * nothing, and the reply names them in `measurement_ids`. When a call
   * ends without an answer (a timeout, a dropped connection), repeat it
   * with the same key: the reply is the first call's ids with `replayed:
   * true`, or the write that had not happened, with `replayed: false` (no
   * key on v0.225.0, memory-cloud#3351). A repeat writes and charges
   * nothing; it does not redo the links and the `supersedes` edge the first
   * call may have left out.
   *
   * @throws Error before any request if `tags` holds more than 50 tags or
   *   a tag longer than 100 characters (the caps memory-cloud v0.82.0+
   *   enforces); if `toolTrigger` is given beside a `details.tool_trigger`;
   *   if `observedAt` is not a form the server accepts or disagrees with
   *   `details.observed_at` (the server's `validation_error`); if
   *   `dedupe` is not `"suggest"` / `"check"` / `"off"`; or if an
   *   observation has a metric, value, unit or time
   *   {@link recordMeasurement} would refuse (`observations[1]: …`).
   * @throws KaguraError with `code` `"idempotency_key_reused"` when the key
   *   already stored a different request (nothing written).
   * @throws KaguraError with `code` `"dedupe_unavailable"` when `dedupe:
   *   "check"` could not embed the summary (nothing written).
   * @throws KaguraStoreTurnsOffError for a `conversation` write to a
   *   context that does not store turns (memory-cloud v0.195.0+): stop
   *   sending turns for the session.
   * @throws KaguraError with `code` `"conflict"` and `details.reason`
   *   `"store_turns_changed"` when a turn-off committed while this turn was
   *   being written (memory-cloud v0.193.0+; nothing written): drop this
   *   turn and go on.
   */
  async remember(options: RememberOptions): Promise<RememberResult> {
    const { details, observed, observations } = checkRememberOptions(options, argNamesOf(options));
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      summary: options.summary,
      content: options.content,
      type: options.type ?? "note",
      importance: options.importance ?? 0.5,
    };
    if (options.tags !== undefined) {
      args.tags = options.tags;
    }
    if (options.sourceUri !== undefined) {
      args.source_uri = options.sourceUri;
    }
    if (options.sourceType !== undefined) {
      args.source_type = options.sourceType;
    }
    // Only send a non-default delivery_mode; the server applies
    // server_default='on_recall' so omitting it stays forward-compatible.
    if (options.deliveryMode !== undefined && options.deliveryMode !== "on_recall") {
      args.delivery_mode = options.deliveryMode;
    }
    if (options.contextSummary !== undefined) {
      args.context_summary = options.contextSummary;
    }
    if (details !== undefined) {
      args.details = details;
    }
    if (options.context !== undefined) {
      args.context = options.context;
    }
    if (options.linkedMemoryIds !== undefined) {
      args.linked_memory_ids = options.linkedMemoryIds;
    }
    if (options.linkedSourceUris !== undefined) {
      args.linked_source_uris = options.linkedSourceUris;
    }
    if (options.supersedes !== undefined) {
      args.supersedes = options.supersedes;
    }
    if (observed !== undefined) {
      args.observed_at = observed;
    }
    if (options.tagsNormalize) {
      args.tags_normalize = true;
    }
    if (isSet(options.dedupe)) {
      args.dedupe = options.dedupe;
    }
    if (options.verbose) {
      args.verbose = true;
    }
    if (observations !== undefined) {
      args.observations = observations;
    }
    if (isSet(options.idempotencyKey)) {
      args.idempotency_key = options.idempotencyKey;
    }
    // The reply as sent, as Python returns its dict: `RememberResult` types
    // every key optional, since `{}` (an empty tool result) comes back too.
    return withReadableFailOpenList(
      await this.callToolChecked("remember", args),
      "plan_headroom",
      PLAN_HEADROOM_NOTICE,
      "remember",
    ) as RememberResult;
  }

  /**
   * Search memories. Returns the API response with a `results` list.
   *
   * Since server v0.108.0 a hit is **compact** unless you pass
   * `verbosity: "full"`: a 160-character summary head and no `tags`,
   * `context_summary` or `scope`. Since v0.114.0 the top results also
   * carry `content` unless you pass `full: 0`. `verbosity`, `full` and
   * `maxChars` are sent only when set. From v0.82.0 a server refuses a
   * tool argument it does not declare (`KaguraError`, code
   * `invalid_argument`), so there `verbosity` needs v0.108.0+ and `full`
   * v0.114.0+; a server before v0.82.0 ignores all three. This method
   * never retries without them: the caller decides. (The `recall` command
   * of the `kagura-memory` bin retries once without the ones the refusal
   * lists in `unknown_arguments`.)
   *
   * The result is the server's reply as sent, typed as
   * {@link RecallResponse}; `confidence` comes first, and its `level`
   * (`high` / `moderate` / `low` / `none`) says whether the hits are worth
   * reading.
   *
   * When the semantic half of a hybrid search (the default `searchMode`)
   * is unavailable, server v0.66.0+ falls back to keyword-only search —
   * `searchMode: "semantic"` still fails — and adds `degraded: true` and
   * `degraded_reason` (`"embedding_unavailable"` or
   * `"vector_search_unavailable"`) instead of failing. Both keys are absent
   * on a normal search. A degraded result has a different `confidence`
   * basis, and an empty one means "search impaired", not "nothing stored".
   *
   * From memory-cloud v0.142.0 (#2508) a row's `supersede_candidate`
   * carries `acceptance`, as {@link reference}'s has since v0.137.0:
   * whether {@link updateMemory}'s `acceptSupersedeCandidate` would go
   * through (`allowed`), and when not, `reason` — `not_writable`,
   * `not_owner`, `newer_candidate` or `edge_exists`. Absent on an older
   * server, on a share-key read and where the server could not evaluate it.
   *
   * From memory-cloud v0.214.0 (#3288) a row the caller did not write by
   * hand carries `origin` ({@link RecallResult.origin}): `connector`,
   * `turns`, `agent`, `member`, `unknown` or `sleep`. A row without it is
   * the caller's own, or the server is older.
   *
   * From memory-cloud v0.230.0 (#3372) a row, a `user_facts` one included,
   * carries `measurement_count` ({@link RecallResult.measurement_count})
   * when numbers are stored with the memory.
   *
   * @throws Error if `query` is empty/whitespace; if neither `contextId`
   *   nor `contextIds` is provided; if `contextIds` has fewer than 2 or
   *   more than 20 IDs; if `searchMode` is invalid; if `verbosity` is not
   *   `"compact"` / `"minimal"` / `"full"`; if `full` (0-100) or `maxChars`
   *   (2,000-100,000) is not an integer in range; if `verbosity: "full"`
   *   comes with `maxChars` below 10,000; or if `observedAfter` /
   *   `observedBefore` / `eventAfter` / `eventBefore` is given beside the
   *   same key in `filters`; or if `semanticWeight` / `bm25Weight` are not
   *   both given, not numbers from 0 to 1, do not sum to 1 (within 1e-6),
   *   or come with a `searchMode` other than `"hybrid"`. Checked before
   *   any request.
   */
  async recall(options: RecallOptions): Promise<RecallResponse> {
    const { query, contextId, contextIds, searchMode } = options;
    if (typeof query !== "string" || !query.trim()) {
      throw new Error("query must be a non-empty string");
    }
    if (contextIds !== undefined) {
      if (contextIds.length < 2 || contextIds.length > 20) {
        throw new Error(`contextIds must contain 2-20 IDs, got ${contextIds.length}`);
      }
    } else if (contextId === undefined) {
      throw new Error("Either contextId or contextIds must be provided");
    }

    const args: Record<string, unknown> = {
      query,
      k: options.k ?? 5,
    };
    if (contextIds !== undefined) {
      args.context_ids = contextIds;
    } else {
      args.context_id = contextId;
    }
    // Send an explicit false: since server v0.69.0 an omitted use_rerank
    // follows the context config, so dropping false would still rerank.
    if (options.useRerank !== undefined) {
      args.use_rerank = options.useRerank;
    }
    // observedAfter / observedBefore (server v0.127.0+) and eventAfter /
    // eventBefore (v0.152.0+) are filter keys, merged into a copy of
    // `filters`, never beside the same key there.
    let filters = options.filters;
    for (const [option, key] of [
      ["observedAfter", "observed_after"],
      ["observedBefore", "observed_before"],
      ["eventAfter", "event_after"],
      ["eventBefore", "event_before"],
    ] as const) {
      const value = options[option];
      if (!isSet(value)) continue;
      if (filters && Object.prototype.hasOwnProperty.call(filters, key)) {
        throw new Error(`${option} and filters.${key} are the same filter; give one of them`);
      }
      filters = { ...filters, [key]: value };
    }
    if (filters && Object.keys(filters).length > 0) {
      args.filters = filters;
    }
    if (searchMode) {
      if (searchMode !== "hybrid" && searchMode !== "semantic" && searchMode !== "keyword") {
        throw new Error(`Invalid searchMode: ${JSON.stringify(searchMode)}`);
      }
      args.search_mode = searchMode;
    }
    const weights = validateHybridWeights(options.semanticWeight, options.bm25Weight, searchMode);
    if (weights) {
      args.semantic_weight = weights.semanticWeight;
      args.bm25_weight = weights.bm25Weight;
    }
    if (options.includeExploreHints) {
      args.include_explore_hints = true;
    }
    const { order } = options;
    if (options.includeSuperseded) {
      args.include_superseded = true;
    } else if (options.includeSuperseded === false && isSet(order)) {
      // #3004: order "date" includes superseded rows unless told not to.
      args.include_superseded = false;
    }
    if (isSet(order)) {
      if (order !== "relevance" && order !== "date") {
        throw new Error(`order must be 'relevance' or 'date', got ${pyRepr(order)}`);
      }
      args.order = order;
    }
    const { verbosity, full, maxChars } = options;
    const maxCharsName = optionLabel(options, "maxChars");
    if (isSet(verbosity)) {
      if (!(RECALL_VERBOSITIES as readonly unknown[]).includes(verbosity)) {
        throw new Error(`verbosity must be 'compact', 'minimal' or 'full', got ${pyRepr(verbosity)}`);
      }
      args.verbosity = verbosity;
    }
    if (isSet(full)) {
      args.full = validateIntRange("full", full, 0, RECALL_FULL_MAX);
    }
    if (isSet(maxChars)) {
      // memory-cloud v0.202.0 (#3155): recall's own floor, 2,000.
      const budget = validateIntRange(maxCharsName, maxChars, RECALL_MAX_CHARS_MIN, MAX_CHARS_MAX);
      // Only an explicit full: an omitted verbosity is the deployment's
      // default, which the server checks against max_chars itself.
      if (verbosity === "full" && budget < MAX_CHARS_MIN) {
        throw new Error(
          `verbosity="full" needs ${maxCharsName} of at least ${MAX_CHARS_MIN}; ` +
            `pass verbosity="compact" or "minimal" under it, or raise ${maxCharsName}`,
        );
      }
      args.max_chars = budget;
    }
    // The reply as sent: Python returns the dict unchecked too.
    return (await this.callToolChecked("recall", args)) as RecallResponse;
  }

  /**
   * List Time Memories whose scheduled window overlaps a range, soonest
   * first. A deterministic time query over `type="time"` memories — not
   * semantic search, no Hebbian side-effects.
   *
   * Since server v0.73.0 each item carries `trigger` (the memory's
   * `details.trigger`) instead of the full `details` object, so
   * `item.details` is `undefined` by default. Pass `includeDetails: true`
   * to get `details` back, or call {@link reference} for one memory.
   */
  async recallUpcoming(options: {
    contextId: string;
    /** Lower bound as naive ISO, or the literal "now". Omit for no lower bound. */
    from?: string;
    /** Upper bound as naive ISO. Omit for an open-ended future window. */
    until?: string;
    /** Maximum results (default 20, server max 100). */
    k?: number;
    /** Return each item's full `details` instead of its `trigger` (default false). */
    includeDetails?: boolean;
  }): Promise<ToolResult> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      k: options.k ?? 20,
    };
    if (options.from !== undefined) {
      args.from = options.from;
    }
    if (options.until !== undefined) {
      args.until = options.until;
    }
    if (options.includeDetails) {
      args.include_details = true;
    }
    return this.callToolChecked("recall_upcoming", args);
  }

  /**
   * List memories near a geographic point, nearest first, each carrying
   * `distance_m`. The WHERE axis — a deterministic spatial query over
   * stored `details.location` coordinates, not semantic search (use
   * {@link recall} for topic search). Mirrors {@link recallUpcoming}.
   *
   * Store a location with
   * `remember({ details: { location: { lat, lon, label } } })`; see
   * {@link MemoryLocation}. Any memory type can carry one.
   *
   * Note: {@link updateMemory} replaces `details` wholesale, so resend
   * `location` when updating details or the memory drops off this axis.
   *
   * `radiusM` is clamped server-side to [1, 1_000_000]; it is forwarded
   * unchanged rather than pre-clamped here, so the server stays the single
   * authority on the bound.
   *
   * Since server v0.82.0 each item carries `location` (the memory's
   * `details.location`) instead of the whole `details`; an older server
   * sends `details`. With `includeDetails: true` the item carries
   * `details` in place of `location`, held to the reply budget (about
   * 20,000 characters): from the last item backwards, an item that does
   * not fit carries `details_omitted: true` and `details_total_chars`
   * instead — read it with {@link reference}. See {@link NearbyMemory}.
   *
   * @throws Error if `lat`/`lon` are not finite numbers in range. The
   *   server rejects these with HTTP 422; failing locally turns the common
   *   swapped-lat/lon mistake into an immediate, named error.
   */
  async recallNearby(options: {
    contextId: string;
    /** Query latitude (-90..90). */
    lat: number;
    /** Query longitude (-180..180). */
    lon: number;
    /** Search radius in meters (default 1000). */
    radiusM?: number;
    /** Maximum results (default 20; the server clamps to 1-100). */
    k?: number;
    /**
     * Return each item's full `details` object in place of its `location`
     * (default false). Details can be large. Sent only when `true`; needs
     * server v0.82.0+, and an older server ignores it and always returns
     * `details`.
     */
    includeDetails?: boolean;
  }): Promise<RecallNearbyResponse> {
    const { lat, lon } = options;
    if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
      throw new Error(`lat must be a finite number between -90 and 90, got ${lat}`);
    }
    if (!Number.isFinite(lon) || lon < -180 || lon > 180) {
      throw new Error(`lon must be a finite number between -180 and 180, got ${lon}`);
    }
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      lat,
      lon,
      radius_m: options.radiusM ?? 1000,
      k: options.k ?? 20,
    };
    if (options.includeDetails) {
      args.include_details = true;
    }
    const result = await this.callToolChecked("recall_nearby", args);
    return result as unknown as RecallNearbyResponse;
  }

  /**
   * Append one numeric observation to a metric's series — the HOW-MUCH
   * axis (server v0.54.0+, memory-cloud #1333).
   *
   * Measurements are a lane **separate from memories**: never embedded,
   * never returned by {@link recall}, never merged or rewritten by Sleep
   * consolidation. The lane is append-only: recording the same point
   * twice stores two rows, and there is no delete. Store raw numbers here
   * (weight, revenue, reps) and prose such as "hit goal weight" with
   * {@link remember}; read a series back with {@link recallSeries}.
   *
   * An older server does not know the tool and answers `unknown_tool`,
   * which throws {@link KaguraError}
   * (`record_measurement failed (unknown_tool): Unknown tool: record_measurement`).
   * From server v0.55.0 an operator can set
   * `SLEEP_MEASUREMENT_RETENTION_DAYS` above 0 (default 0, keep forever),
   * and Sleep then **hard-deletes** older observations, which
   * {@link rollbackSleepRun} cannot restore.
   *
   * The result is read as the Python SDK's `MeasurementResult` model
   * reads it: its keys in its order, `unit` `null` when absent, other
   * fields dropped.
   *
   * @throws Error before any request when `metric` is empty or over 64
   *   characters, `value` is not a finite number, `unit` is empty or over
   *   32 characters, or `measuredAt` is an invalid `Date` — the Python
   *   SDK's messages.
   * @throws KaguraNotFoundError if the context is not found (or an agent
   *   binding forbids writing to it).
   * @throws KaguraPermissionError for a read-only viewer.
   * @throws KaguraResponseError if the result is not a `MeasurementResult`
   *   (`operation` `"record_measurement"`).
   */
  async recordMeasurement(options: RecordMeasurementOptions): Promise<MeasurementResult> {
    validateMetric(options.metric);
    const value = measurementValue(options.value);
    const { unit } = options;
    if (isSet(unit)) validateUnit(unit);

    const args: Record<string, unknown> = {
      context_id: options.contextId,
      metric: options.metric,
      value,
    };
    // `is not None`, as Python checks it: an empty `measuredAt` is sent,
    // for the server to refuse.
    if (isSet(options.measuredAt)) {
      args.measured_at = isoArg(options.measuredAt, "measuredAt");
    }
    if (isSet(unit)) {
      args.unit = unit;
    }
    if (isSet(options.details)) {
      args.details = options.details;
    }
    return readMeasurementResult(await this.callToolChecked("record_measurement", args));
  }

  /**
   * Read one metric's series, bucketed by period and aggregated per
   * bucket (server v0.54.0+, memory-cloud #1333).
   *
   * A **deterministic query**, not search, over the lane
   * {@link recordMeasurement} writes. Buckets align to UTC boundaries, so a
   * local day may span two; empty buckets are omitted, oldest first. The
   * result's `count` is the number of buckets, not of observations.
   *
   * Only `metric` is checked locally. The server is the authority on
   * `period`, `agg` and the window: it refuses an unknown value, a start
   * not before the end, and a window over 365 days with a
   * `validation_error` ({@link KaguraError}). An older server answers
   * `unknown_tool`, as for {@link recordMeasurement}.
   *
   * The result is read as the Python SDK's `MeasurementSeries` model
   * reads it: its keys in its order, other fields dropped. `period` and
   * `agg` echo what the server applied, as plain strings.
   *
   * @throws Error before any request when `metric` is empty or over 64
   *   characters, or `start` / `end` is an invalid `Date`.
   * @throws KaguraNotFoundError if the context is not found.
   * @throws KaguraResponseError if the result is not a `MeasurementSeries`
   *   (`operation` `"recall_series"`).
   */
  async recallSeries(options: RecallSeriesOptions): Promise<MeasurementSeries> {
    validateMetric(options.metric);

    const args: Record<string, unknown> = { context_id: options.contextId, metric: options.metric };
    if (isSet(options.period)) {
      args.period = options.period;
    }
    if (isSet(options.agg)) {
      args.agg = options.agg;
    }
    if (isSet(options.start)) {
      args.start = isoArg(options.start, "start");
    }
    if (isSet(options.end)) {
      args.end = isoArg(options.end, "end");
    }
    return readMeasurementSeries(await this.callToolChecked("recall_series", args));
  }

  /**
   * List what a context has recorded: one row per exact `(metric, unit)`
   * pair, with its count and latest value (memory-cloud v0.225.0+,
   * memory-cloud#3344).
   *
   * The way to find the metric names {@link recallSeries} and
   * {@link listMeasurements} take. Both count and latest value are of the
   * observations the caller can read, and with `tags` or `sourceRef` of
   * those whose memory matches. It takes no metric, unit or time filter.
   *
   * Call again with `cursor: result.next_cursor` and the same filters while
   * `result.has_more`. A cursor belongs to one context, one of the two lists
   * and one set of filters; the server refuses it with any other
   * (`validation_error`).
   *
   * An older server answers `unknown_tool`, as for {@link recordMeasurement}.
   * This and {@link listMeasurements} call the MCP tools, as the rest of the
   * measurement lane does; the REST twins (`GET
   * /api/v1/contexts/{context_id}/measurements/metrics` and
   * `…/measurements`) answer the same rows and cursors and are not wrapped.
   *
   * @throws Error before any request when `tags` is not a list of strings.
   * @throws KaguraNotFoundError if the context is not found.
   * @throws KaguraError for a refused filter or cursor (`validation_error`).
   * @throws KaguraResponseError if the result is not a
   *   `MeasurementMetricList` (`operation` `"list_measurement_metrics"`).
   */
  async listMeasurementMetrics(options: ListMeasurementMetricsOptions): Promise<MeasurementMetricList> {
    const args = { context_id: options.contextId, ...measurementListArgs(options) };
    const result = await this.callToolChecked("list_measurement_metrics", args);
    return readMeasurementPage(
      result,
      "list_measurement_metrics",
      "MeasurementMetricList",
      "metrics",
      readMeasurementMetric,
    );
  }

  /**
   * List the single observations of a context, newest first (memory-cloud
   * v0.225.0+, memory-cloud#3344); {@link recallSeries} aggregates them
   * instead.
   *
   * Without filters the pages cover every retained observation the caller
   * can read: no default window, no 365-day limit. An observation stored
   * with a memory (`memory_id`) is listed only while that memory is
   * readable. Units are compared as recorded, never converted.
   *
   * Pages as {@link listMeasurementMetrics} does. Observations recorded
   * meanwhile never shift a page; newer ones are on a new first page.
   *
   * @throws Error before any request when `metric` is empty or over 64
   *   characters, `unit` is empty or over 32, `start` / `end` is an invalid
   *   `Date`, or `tags` is not a list of strings.
   * @throws KaguraNotFoundError if the context is not found.
   * @throws KaguraError for a refused filter or cursor (`validation_error`:
   *   a `unitMode` that does not fit `unit`, a `start` or `end` that is not
   *   ISO 8601, a `start` not before `end`), and `unknown_tool` from an older
   *   server.
   * @throws KaguraResponseError if the result is not a `MeasurementList`
   *   (`operation` `"list_measurements"`).
   */
  async listMeasurements(options: ListMeasurementsOptions): Promise<MeasurementList> {
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (isSet(options.metric)) {
      validateMetric(options.metric);
      args.metric = options.metric;
    }
    if (isSet(options.unitMode)) {
      args.unit_mode = options.unitMode;
    }
    if (isSet(options.unit)) {
      validateUnit(options.unit);
      args.unit = options.unit;
    }
    if (isSet(options.start)) {
      args.start = isoArg(options.start, "start");
    }
    if (isSet(options.end)) {
      args.end = isoArg(options.end, "end");
    }
    Object.assign(args, measurementListArgs(options));
    const result = await this.callToolChecked("list_measurements", args);
    return readMeasurementPage(
      result,
      "list_measurements",
      "MeasurementList",
      "measurements",
      readMeasurementObservation,
    );
  }

  /**
   * Deterministically load a context's pinned (`delivery_mode="always"`)
   * memories — the complete, unranked pinned set on every call.
   *
   * The set is bounded, never silently dropped: when more pinned memories
   * exist than `cap` or `maxChars` allows, the response `truncated` flag
   * is true and `total_available` reports the real count;
   * `context_summary_omitted: true` says the budget took `context_summary`
   * off the items.
   *
   * @throws Error if `maxChars` is not an integer in 10,000-100,000,
   *   before any request.
   */
  async loadPinned(options: {
    contextId: string;
    /** Override the maximum number returned (1-1000); omit for server default. */
    cap?: number;
    /**
     * Response budget in characters, not tokens: 10,000-100,000 (server
     * default 20,000). Over budget the server leaves `context_summary` out
     * of every item first (`context_summary_omitted: true`), then cuts
     * items from the end (`truncated: true`). Sent only when set; needs
     * server v0.82.0+, and an older server ignores it.
     */
    maxChars?: number;
  }): Promise<ToolResult> {
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (options.cap !== undefined) {
      args.cap = options.cap;
    }
    if (isSet(options.maxChars)) {
      args.max_chars = validateMaxChars(options.maxChars);
    }
    return this.callToolChecked("load_pinned", args);
  }

  /**
   * Deterministically load a context's guardrail set for a client-side
   * hook — {@link loadPinned}'s twin (server v0.74.0+).
   *
   * Two lanes, each capped on its own: `pinned` (`delivery_mode="always"`)
   * and `tool_triggered`, every memory carrying `details.tool_trigger`
   * ({@link ToolTrigger}). `cap` bounds the tool-triggered lane only, so a
   * large pinned set never crowds guardrails out. Trusted-tier rows only;
   * the patterns come back as data — the server never runs them.
   *
   * Never silently dropped: check `tool_triggered_truncated` /
   * `pinned_truncated` before treating the set as complete.
   *
   * @throws Error if `maxChars` is not an integer in 10,000-100,000,
   *   before any request.
   */
  async loadGuardrails(options: {
    contextId: string;
    /** Override the tool-triggered cap (1-1000); omit for server default. */
    cap?: number;
    /**
     * Response budget in characters, not tokens: 10,000-100,000 (server
     * default 20,000). Over budget the server drops the `index` rows
     * (v0.127.0+) first, then leaves `context_summary` out of the pinned
     * items (`context_summary_omitted: true`), then cuts pinned and then
     * tool-triggered items from the end, setting that lane's
     * `*_truncated`. Sent only when set; needs server v0.82.0+, and an
     * older server ignores it. The REST twin
     * (`MemoryClient.loadGuardrails`) takes no `maxChars`.
     */
    maxChars?: number;
  }): Promise<LoadGuardrailsResponse> {
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (options.cap !== undefined) {
      args.cap = options.cap;
    }
    if (isSet(options.maxChars)) {
      args.max_chars = validateMaxChars(options.maxChars);
    }
    const result = await this.callToolChecked("load_guardrails", args);
    return result as unknown as LoadGuardrailsResponse;
  }

  /**
   * Record whether a recalled memory was useful for a query — an
   * append-only usefulness signal, kept in a separate lane from knowledge
   * (never pollutes recall).
   */
  async feedback(options: {
    contextId: string;
    memoryId: string;
    helpful: boolean;
    /** Recall query this feedback is about (max 1024 chars). */
    query?: string;
    /** Free-text note, e.g. why the result was wrong (max 2000 chars). */
    note?: string;
  }): Promise<ToolResult> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      memory_id: options.memoryId,
      helpful: options.helpful,
    };
    if (options.query !== undefined) {
      args.query = options.query;
    }
    if (options.note !== undefined) {
      args.note = options.note;
    }
    return this.callToolChecked("feedback", args);
  }

  /**
   * Set ephemeral agent run-state at `(contextId, key)` — a TTL-bounded
   * key/value lane kept separate from memories and excluded from recall.
   * Use remember() for durable knowledge.
   *
   * @throws Error if `value` is longer than 16,384 characters as compact
   *   JSON (the cap memory-cloud v0.82.0+ enforces), before any request.
   */
  async setState(options: {
    contextId: string;
    /** State key (max 255 chars); re-use overwrites. */
    key: string;
    /**
     * Arbitrary JSON value, at most 16,384 characters as compact JSON —
     * measured as the server measures it (`ensure_ascii=False`, no
     * spaces, in code points). Store large data as a memory and keep its
     * id here.
     */
    value: unknown;
    /** TTL in seconds (server clamps to 30 days); omit for no expiry. */
    ttlSeconds?: number;
  }): Promise<ToolResult> {
    validateStateValue(options.value);
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      key: options.key,
      value: options.value,
    };
    if (options.ttlSeconds !== undefined) {
      args.ttl_seconds = options.ttlSeconds;
    }
    return this.callToolChecked("set_state", args);
  }

  /**
   * Read ephemeral agent run-state. Supply `key` to read one value, omit
   * it to list the context's live entries.
   *
   * Since memory-cloud v0.82.0 (#1743) the list is paged in key order, 50
   * entries a page by default (`limit`) within a 20,000-character budget
   * by default (`maxChars`). The reply then carries `has_more` and
   * `next_cursor`; pass `next_cursor` back as `cursor` for the next page.
   * A value too large for the page is named in `omitted_keys` instead
   * (read it by `key`). Older servers return every entry and no paging
   * fields, and ignore `cursor`, `limit` and `maxChars`.
   *
   * @throws Error before any request if `cursor`, `limit` or `maxChars`
   *   is given together with `key`, or `limit` / `maxChars` is not an
   *   integer in range.
   */
  async getState(options: {
    contextId: string;
    /** The state key to read; omit to list the live entries. */
    key?: string;
    /**
     * List mode only: the `next_cursor` of the previous page. Sent only
     * when set (memory-cloud v0.82.0+).
     */
    cursor?: string;
    /**
     * List mode only: entries per page, 1-200 (the server's default is
     * 50). Checked before any request and sent only when set
     * (memory-cloud v0.82.0+).
     */
    limit?: number;
    /**
     * List mode only: the page's budget in characters, not tokens,
     * 10,000-100,000 (the server's default is 20,000). Checked before any
     * request and sent only when set (memory-cloud v0.82.0+).
     */
    maxChars?: number;
  }): Promise<ToolResult> {
    // `null` is unset, as Python's `None` is.
    const { cursor, limit, maxChars } = options;
    const given: Array<[string, unknown]> = [
      ["cursor", cursor],
      ["limit", limit],
      ["maxChars", maxChars],
    ];
    const sent = given.filter(([, value]) => isSet(value)).map(([name]) => name);
    if (isSet(options.key) && sent.length > 0) {
      // The Python SDK 0.44.0's ValueError text, which names each list-mode
      // argument given (`cursor, limit: …`): the server reads them in list
      // mode only, so with a key they would be dropped.
      throw new Error(`${sent.join(", ")}: list mode only; omit key to list the entries`);
    }
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (isSet(options.key)) {
      args.key = options.key;
    }
    if (isSet(cursor)) {
      args.cursor = cursor;
    }
    if (isSet(limit)) {
      args.limit = validateIntRange("limit", limit, 1, STATE_LIST_MAX_LIMIT);
    }
    if (isSet(maxChars)) {
      args.max_chars = validateMaxChars(maxChars);
    }
    return this.callToolChecked("get_state", args);
  }

  // -------------------------------------------------------------------
  // Agent control plane (server v0.49.0+, RFC-0002; issues #1/#2/#3)
  // -------------------------------------------------------------------

  /**
   * Unwrap an object envelope (`agent`, `binding`, `report`, …) from a
   * tool result.
   *
   * Match the Python port's `result["<key>"]`: a missing envelope is a
   * contract violation, surfaced loudly rather than as a partial object.
   */
  private static expectEnvelope(
    result: ToolResult,
    key: string,
    operation: string,
  ): Record<string, unknown> {
    const envelope = result[key];
    if (typeof envelope !== "object" || envelope === null || Array.isArray(envelope)) {
      throw new KaguraConnectionError(
        `Unexpected ${operation} response: missing '${key}' envelope.`,
      );
    }
    return envelope as Record<string, unknown>;
  }

  /**
   * Register an AI agent in the workspace Agent Registry.
   *
   * Calls the `register_agent` MCP tool (server v0.49.0+, RFC-0002 P0-1,
   * memory-cloud #1274) — owner/admin only. An agent is a
   * workspace-scoped registry entry (name unique per workspace) that
   * anchors context bindings, agent-bound credentials,
   * {@link getAgentBootstrap}, and audit correlation — it is a resource,
   * NOT a principal. New agents start with `status="active"` and
   * `enforcement_mode="enforce"`.
   *
   * Requires memory-cloud v0.49.0+ — older servers return an MCP
   * "tool not found" error. That predates {@link MIN_SERVER_VERSION}, so
   * any server {@link checkServerVersion} does not warn about has it.
   *
   * @throws KaguraError on name conflict, agent quota, or insufficient
   *   role (owner/admin required).
   */
  async registerAgent(options: RegisterAgentOptions): Promise<Agent> {
    const args: Record<string, unknown> = { name: options.name };
    if (options.description !== undefined) {
      args.description = options.description;
    }
    if (options.framework !== undefined) {
      args.framework = options.framework;
    }
    if (options.environment !== undefined) {
      args.environment = options.environment;
    }
    if (options.version !== undefined) {
      args.version = options.version;
    }
    const result = await this.callToolChecked("register_agent", args);
    return KaguraClient.expectEnvelope(result, "agent", "register_agent") as unknown as Agent;
  }

  /**
   * Fetch one registered agent by id (owner/admin only).
   *
   * @throws KaguraNotFoundError when the agent does not exist. The 404 is
   *   uniform (CWE-639) — nonexistent and not-yours are indistinguishable
   *   by design, so it does NOT prove the agent is absent.
   */
  async getAgent(agentId: string): Promise<Agent> {
    const result = await this.callToolChecked("get_agent", { agent_id: agentId });
    return KaguraClient.expectEnvelope(result, "agent", "get_agent") as unknown as Agent;
  }

  /**
   * List the workspace's registered agents, newest first (owner/admin
   * only).
   *
   * Since memory-cloud v0.82.0 (#1743) the tool returns 50 agents a page
   * with `has_more` / `next_cursor`; this method follows the cursor and
   * returns every agent, at most 50 pages (an older server answers in one
   * page). The cursor is an offset, so an agent registered or deleted
   * between two calls shifts the rows: an agent an earlier page returned
   * is dropped from a later one (each `id` once), but one deleted between
   * calls can make the next page skip an agent. Each row's `description`
   * is a 200-character preview there, with `description_truncated` set
   * when it was cut — {@link getAgent} returns it whole.
   *
   * @throws KaguraResponseError when a page says `has_more` without a
   *   `next_cursor` or repeats an earlier one, or the list is not complete
   *   after 50 pages.
   */
  async listAgents(): Promise<Agent[]> {
    return (await this.collectPages("list_agents", "agents")) as Agent[];
  }

  /**
   * Every row of a cursor-paged MCP list tool (memory-cloud v0.82.0+,
   * #1743), as Python's `_collect_pages` gathers them.
   *
   * The first call sends no paging argument, so an older server, which
   * pages nothing and sends no `has_more`, answers in one call. Each later
   * call sends only `cursor`, the `next_cursor` of the page before
   * ({@link iterPages}). A row whose `id` an earlier page already returned
   * is dropped (the first occurrence is kept).
   *
   * @throws KaguraResponseError labelled `tool` when `has_more` comes
   *   without a usable `next_cursor` or with one an earlier page already
   *   sent, or the list is not complete after 50 pages.
   */
  private async collectPages(tool: string, key: string): Promise<unknown[]> {
    const rows: unknown[] = [];
    const returnedIds = new Set<unknown>();
    const pages = iterPages(tool, (cursor) => this.callToolChecked(tool, cursor === undefined ? {} : { cursor }));
    for await (const result of pages) {
      const items = Array.isArray(result[key]) ? (result[key] as unknown[]) : [];
      rows.push(...items.filter((row) => !returnedIds.has(rowId(row))));
      for (const row of items) {
        const id = rowId(row);
        if (id !== undefined) returnedIds.add(id);
      }
    }
    return rows;
  }

  /**
   * Update a registered agent, including lifecycle transitions
   * (owner/admin only).
   *
   * `status` is the **fail-closed kill switch**: `"suspended"` /
   * `"retired"` agents cause every key bound to them to be rejected at
   * verify time. Setting `enforcementMode` from `"enforce"` to
   * `"shadow"` is an audited privilege-widening event.
   *
   * Set-only wrapper: omitted fields are left untouched. The server's
   * null-clears-a-metadata-field semantics is not expressible through
   * this wrapper — clear fields via the web UI or the raw API.
   *
   * @throws Error when no update field is provided (the call would be an
   *   empty no-op request).
   */
  async updateAgent(options: UpdateAgentOptions): Promise<Agent> {
    const changes: Record<string, unknown> = {};
    if (options.name !== undefined) {
      changes.name = options.name;
    }
    if (options.description !== undefined) {
      changes.description = options.description;
    }
    if (options.framework !== undefined) {
      changes.framework = options.framework;
    }
    if (options.environment !== undefined) {
      changes.environment = options.environment;
    }
    if (options.version !== undefined) {
      changes.version = options.version;
    }
    if (options.status !== undefined) {
      changes.status = options.status;
    }
    if (options.enforcementMode !== undefined) {
      changes.enforcement_mode = options.enforcementMode;
    }
    if (Object.keys(changes).length === 0) {
      throw new Error("updateAgent requires at least one field to update");
    }
    const result = await this.callToolChecked("update_agent", {
      agent_id: options.agentId,
      ...changes,
    });
    return KaguraClient.expectEnvelope(result, "agent", "update_agent") as unknown as Agent;
  }

  /**
   * Hard-delete an Agent Registry row (owner/admin only). Returns true
   * once the server confirms deletion.
   *
   * Permanent, and cascades every API key bound to the agent
   * (fail-closed). Prefer `updateAgent({status: "retired"})` for
   * operational retirement.
   */
  async deleteAgent(agentId: string): Promise<boolean> {
    const result = await this.callToolChecked("delete_agent", { agent_id: agentId });
    return result.deleted === undefined ? true : Boolean(result.deleted);
  }

  /**
   * Build the omit-when-undefined binding scope trio shared by
   * {@link bindAgentContext} and {@link updateAgentBinding} — the port of
   * the Python SDK's `_binding_scope_payload`. To expose the per-memory
   * filters (server v0.51.0+), extend {@link AgentBindingScopeOptions} and
   * map the new fields here.
   */
  private static bindingScopeArgs(options: AgentBindingScopeOptions): Record<string, unknown> {
    const args: Record<string, unknown> = {};
    if (options.canRead !== undefined) {
      args.can_read = options.canRead;
    }
    if (options.writePolicy !== undefined) {
      args.write_policy = options.writePolicy;
    }
    if (options.isDefault !== undefined) {
      args.is_default = options.isDefault;
    }
    return args;
  }

  /**
   * Bind an agent to a context — purely subtractive scoping.
   *
   * Calls the `bind_agent_context` MCP tool (server v0.49.0+, RFC-0002
   * P0-2, memory-cloud #1275) — owner/admin only. The effective
   * permission for an agent-bound request is the existing RBAC decision
   * ∩ binding. Under `enforcement_mode="enforce"`, contexts WITHOUT a
   * binding row are denied for the agent (default-deny); under
   * `"shadow"`, violations are only logged.
   *
   * @throws KaguraNotFoundError when the agent or context is not found.
   * @throws KaguraError on duplicate binding or other server-side error.
   */
  async bindAgentContext(options: BindAgentContextOptions): Promise<AgentBinding> {
    const result = await this.callToolChecked("bind_agent_context", {
      agent_id: options.agentId,
      context_id: options.contextId,
      ...KaguraClient.bindingScopeArgs(options),
    });
    return KaguraClient.expectEnvelope(result, "binding", "bind_agent_context") as unknown as AgentBinding;
  }

  /** List an agent's context bindings (owner/admin only). */
  async listAgentBindings(agentId: string): Promise<AgentBinding[]> {
    const result = await this.callToolChecked("list_agent_bindings", { agent_id: agentId });
    const bindings = result.bindings;
    return Array.isArray(bindings) ? (bindings as unknown as AgentBinding[]) : [];
  }

  /**
   * Update a binding's scoping fields (owner/admin only).
   *
   * `context_id` is immutable — {@link unbindAgentContext} and re-
   * {@link bindAgentContext} to re-target. Changes are audited with
   * old→new values.
   *
   * @throws Error when no scoping field is provided (the call would be
   *   an empty no-op request).
   */
  async updateAgentBinding(options: UpdateAgentBindingOptions): Promise<AgentBinding> {
    const changes = KaguraClient.bindingScopeArgs(options);
    if (Object.keys(changes).length === 0) {
      throw new Error(
        "updateAgentBinding requires at least one of canRead, writePolicy, or isDefault",
      );
    }
    const result = await this.callToolChecked("update_agent_binding", {
      agent_id: options.agentId,
      binding_id: options.bindingId,
      ...changes,
    });
    return KaguraClient.expectEnvelope(result, "binding", "update_agent_binding") as unknown as AgentBinding;
  }

  /**
   * Delete a binding — the agent loses that context (owner/admin only).
   * Returns true once the server confirms deletion.
   *
   * Under `enforcement_mode="enforce"` the agent's requests against the
   * unbound context are denied afterwards (uniform `context_not_found`).
   */
  async unbindAgentContext(options: { agentId: string; bindingId: string }): Promise<boolean> {
    const result = await this.callToolChecked("unbind_agent_context", {
      agent_id: options.agentId,
      binding_id: options.bindingId,
    });
    return result.deleted === undefined ? true : Boolean(result.deleted);
  }

  /**
   * Rehydrate an agent's cognitive state in one session-start call.
   *
   * Calls the `get_agent_bootstrap` MCP tool (server v0.49.0+, RFC-0002
   * P0-3, memory-cloud #1276). The server composes existing primitives —
   * context guide + pinned memories ({@link loadPinned}) + a trusted-only
   * {@link recall} (only when `query` is supplied) + upcoming time
   * memories ({@link recallUpcoming}) + the agent-state lane
   * ({@link getState}) — with bounds, ordering, and trust filtering
   * inherited from those standalone tools, not re-specified.
   *
   * Components are **fail-soft**: a failing component reports
   * `{"status": "error", ...}` under `components` while the rest still
   * return, with the top-level `degraded` flag set. Identity and
   * authorization failures are total and throw instead. A keyword-only
   * recall (see {@link recall}) sets the top-level flag too (server
   * v0.66.0+), along with `components.recall.degraded`; its
   * `degraded_reason` tells an impaired recall from a failed component.
   *
   * The REST companion (`POST /api/v1/agents/{agent_id}/bootstrap`) is
   * available via `AgentsClient` for API-key-only callers such as
   * agent-bound member keys.
   *
   * Since server v0.82.0 the reply is held to `maxChars` (default 20,000
   * characters): `context_summary_omitted: true` and a component's
   * `truncated: true` say what the budget took. Since v0.110.0 the recall
   * component's rows are {@link recall}'s `verbosity: "full"` rows without
   * `supersede_candidate` and without content.
   *
   * @throws Error if `maxChars` is not an integer in 10,000-100,000,
   *   before any request.
   * @throws KaguraNotFoundError when the agent or context is not found
   *   (uniform 404 — nonexistent and not-yours are indistinguishable by
   *   design).
   * @throws KaguraError on invalid arguments or other server-side error.
   */
  async getAgentBootstrap(options: GetAgentBootstrapOptions): Promise<AgentBootstrapResponse> {
    const result = await this.callToolChecked("get_agent_bootstrap", {
      agent_id: options.agentId,
      ...buildBootstrapPayload(options),
    });
    return result as unknown as AgentBootstrapResponse;
  }

  /**
   * List the contexts the caller can see, most recently used first.
   *
   * Since server v0.73.0 this is a slim name→id directory: each item is
   * `{id, name, is_private, is_locked, last_used_at}` and carries no
   * `summary` or `embedding_model` unless asked for. Narrow a large
   * workspace with `listContexts({ nameContains, includeDetails: true })`,
   * or read one context in full with {@link getContextInfo}.
   *
   * From memory-cloud v0.169.0 the workspace comes from the workspace-scoped
   * API key, the workspace in the MCP URL, or the user's current workspace,
   * in that order. `count` is the number of visible contexts before filtering
   * from v0.170.0 onward, and workspace quota usage on earlier servers.
   * `total` is this page's size. `can_create` and the response `limit` are
   * workspace-wide. `hint` can explain an empty directory or a full workspace
   * with fewer visible contexts than its limit.
   *
   * Since server v0.82.0 (memory-cloud#1743) the directory is paged: 100
   * contexts a page by default (20 with `includeDetails` and no
   * `nameContains`), or `limit`, and a page also stops at the server's
   * 20,000-character budget. That budget is fixed: `list_contexts`
   * declares no `max_chars`. `has_more` says more contexts follow; pass
   * `next_cursor` back as `cursor` for the next page, with the same
   * `nameContains`.
   *
   * The envelope's `limit` is the plan's context maximum, not the page
   * size option of the same name.
   *
   * From memory-cloud v0.177.0 (#2972) `workspaceId` names the listed
   * workspace instead: the caller must be a member of it, its slot must be
   * active and the account must hold a seat on its plan. For a workspace
   * other than the connection's, `count` / `total` describe that workspace,
   * `limit` and `can_create` are absent ({@link createContext} creates in
   * the connection's workspace), and an empty listing's `hint` says that
   * contexts there are created from a connection to it (`/mcp/w/<id>`).
   * Naming the connection's own workspace answers as without it. The reply
   * may also carry `other_workspaces` (how many other usable workspaces the
   * account has) and `workspaces_hint` (see {@link ListContextsResponse}).
   *
   * @throws Error before any request if `limit` is not an integer in
   *   1-200, or is above 20 with `includeDetails` and no non-blank
   *   `nameContains` (the server refuses that page with
   *   `validation_error`), or if `workspaceId` is blank.
   * @throws KaguraPermissionError when `workspaceId` names a workspace the
   *   caller is not a member of (or a deleted one), or under a
   *   workspace-scoped API key any workspace but the key's: the same
   *   `permission_denied` for each (`requiredRole` `"viewer"`).
   * @throws KaguraFeatureNotAvailableError when the account has no seat on
   *   that workspace's plan (`feature_not_available`).
   * @throws KaguraError with `code` `"workspace_suspended"` for a workspace
   *   whose slot is suspended, or `"invalid_argument"` for a `workspaceId`
   *   that is not a UUID or one sent to a server from v0.82.0 to v0.176.x
   *   (a server before v0.82.0 ignores it).
   */
  async listContexts(options: ListContextsOptions = {}): Promise<ListContextsResponse> {
    const nameContains = normalizeNameContains(options.nameContains);
    if (typeof options.workspaceId === "string" && pyStrip(options.workspaceId) === "") {
      // The server reads "" as no argument: it would list the connection's
      // workspace, not the one asked for.
      // The Python SDK 0.49.0's words, with this SDK's names.
      throw new Error(
        "workspaceId is blank: the server would list the connection's workspace; pass a " +
          "workspace id from listWorkspaces() or omit it",
      );
    }
    let limit: number | undefined;
    if (isSet(options.limit)) {
      limit = validateIntRange("limit", options.limit, 1, LIST_CONTEXTS_MAX_LIMIT);
      if (detailsPageOverCap(options.includeDetails, nameContains, limit)) {
        throw new Error(
          "includeDetails returns full summaries: pass nameContains or a limit of at most " +
            `${LIST_CONTEXTS_DETAILS_MAX_LIMIT}, got ${limit}`,
        );
      }
    }
    const args: Record<string, unknown> = {};
    if (nameContains !== undefined) {
      args.name_contains = nameContains;
    }
    if (options.includeSummary) {
      args.include_summary = true;
    }
    if (options.includeDetails) {
      args.include_details = true;
    }
    if (options.includeStats) {
      args.include_stats = true;
    }
    if (isSet(options.cursor)) {
      args.cursor = options.cursor;
    }
    if (limit !== undefined) {
      args.limit = limit;
    }
    if (isSet(options.workspaceId)) {
      args.workspace_id = options.workspaceId;
    }
    const result = await this.callToolChecked("list_contexts", args);
    return result as unknown as ListContextsResponse;
  }

  /**
   * List the workspaces the account is a member of, with its role in each.
   *
   * Calls the `list_workspaces` MCP tool (memory-cloud v0.177.0+, #2972)
   * with no arguments. Each {@link AccountWorkspace} carries `id`, `name`,
   * `role` (the account's role there), `current` (this connection's
   * workspace) and `usable`: whether `listContexts({ workspaceId: id })`
   * lists it now, with `reason` (`workspace_suspended` or
   * `feature_not_available`, the code that call would answer) when it is
   * not. Pass an `id` as {@link listContexts}' `workspaceId`.
   *
   * The tool is in the `full` profile only, so a bare `/mcp` URL (`core`)
   * does not list it in `tools/list`; like every tool it is callable from
   * any URL, which is what this method does, except one with `strict=1`
   * that does not list it (v0.229.0+, `permission_denied`). With a
   * workspace-scoped API key only the key's workspace is listed. It answers while the
   * connection's workspace is suspended (the slot gate and the daily MCP
   * call limit do not apply to it), so it is how an account finds a usable
   * workspace then. It needs no owner key, but a connector key may not call
   * it (memory-cloud v0.173.0+ lets one call only the connector worker's
   * tools).
   *
   * @throws KaguraError with `code` `"unknown_tool"` on a server before
   *   v0.177.0, which has no such tool.
   * @throws KaguraPermissionError under a connector key (`permission_denied`,
   *   `error_code` `AUTH-204` in `details`).
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"list_workspaces"`).
   */
  async listWorkspaces(): Promise<AccountWorkspaceList> {
    const result = await this.callToolChecked("list_workspaces", {});
    const read = readModel(result, ACCOUNT_WORKSPACE_LIST, "list_workspaces");
    return retainModelDump(result, ACCOUNT_WORKSPACE_LIST, read) as unknown as AccountWorkspaceList;
  }

  /**
   * List the tag vocabulary in a context with usage counts and recency.
   *
   * Call before remember() to reuse existing tag spellings, or before
   * recall() with tag filters. Requires memory-cloud server v0.15.4+.
   * A `withTags` drill-down is sent to the REST tags route rather than MCP
   * (see {@link ListTagsOptions.withTags}); the result has the same shape.
   *
   * @throws Error if `limit`, `minCount`, `prefix` or `withTags` is out of
   *   range, before any request.
   * @throws KaguraNotFoundError if the context does not exist or the caller
   *   cannot see it.
   */
  async listTags(options: ListTagsOptions): Promise<ListTagsResponse> {
    const limit = options.limit ?? 50;
    const minCount = options.minCount ?? 1;
    const prefix = options.prefix ?? "";
    if (limit < 1 || limit > 500) {
      throw new Error(`limit must be between 1 and 500, got ${limit}`);
    }
    if (minCount < 1 || minCount > 10_000) {
      throw new Error(`minCount must be between 1 and 10000, got ${minCount}`);
    }
    if (prefix.length > 200) {
      throw new Error(`prefix must be at most 200 characters, got ${prefix.length}`);
    }
    // Normalized as the server normalizes it, so the limits below judge the
    // list the server would. An empty drill-down matches everything
    // (`tags @> '{}'`), so it is the same as none.
    const withTags = (options.withTags ?? []).map((t) => t.trim()).filter((t) => t !== "");
    if (withTags.length > 50) {
      throw new Error(`withTags accepts at most 50 tags, got ${withTags.length}`);
    }
    // In code points, as the server's len() counts, not UTF-16 units.
    const tooLong = withTags.map((t) => [...t].length).find((n) => n > 200);
    if (tooLong !== undefined) {
      throw new Error(`each withTags value must be at most 200 characters, got ${tooLong}`);
    }
    const sort = options.sort ?? "count";

    if (withTags.length > 0) {
      // MCP list_tags has with_tags only from server v0.77.0
      // (memory-cloud#1669); an older one silently returns the whole
      // vocabulary (#47). REST until MIN_SERVER_VERSION >= 0.77.0.
      return this.listTagsViaRest(options.contextId, {
        limit,
        min_count: minCount,
        sort,
        prefix: prefix || undefined,
        with_tags: withTags,
      });
    }

    const args: Record<string, unknown> = {
      context_id: options.contextId,
      limit,
      min_count: minCount,
      sort,
    };
    if (prefix) {
      args.prefix = prefix;
    }
    const result = await this.callToolChecked("list_tags", args);
    this.rememberContextName(result);
    return result as unknown as ListTagsResponse;
  }

  /**
   * The `listTags` drill-down over `GET /api/v1/contexts/{id}/tags`,
   * reshaped to exactly what MCP `list_tags` returns: the route adds a
   * `sample_summary` (always null) but sends no `status`, and sends
   * `context_name` only from server v0.77.0.
   */
  private async listTagsViaRest(
    contextId: string,
    params: Record<string, unknown>,
  ): Promise<ListTagsResponse> {
    // One segment, so a caller's id cannot add segments to the request path.
    const body = await this.restGet<unknown>(
      `/api/v1/contexts/${contextSegment(contextId)}/tags`,
      params,
      { operation: "list_tags", notFoundCode: "context_not_found" },
    );
    const record =
      typeof body === "object" && body !== null && !Array.isArray(body)
        ? (body as Record<string, unknown>)
        : {};
    const rawTags = record.tags;
    if (
      typeof record.context_id !== "string" ||
      !Array.isArray(rawTags) ||
      typeof record.total !== "number"
    ) {
      throw new KaguraConnectionError(
        "Unexpected list_tags response: missing 'context_id', 'tags' or 'total'.",
      );
    }
    const tags: TagInfo[] = rawTags.map((item: unknown) => {
      const tag = typeof item === "object" && item !== null ? (item as Record<string, unknown>) : {};
      if (typeof tag.tag !== "string" || typeof tag.count !== "number") {
        throw new KaguraConnectionError(
          "Unexpected list_tags response: a tag without 'tag' or 'count'.",
        );
      }
      return {
        tag: tag.tag,
        count: tag.count,
        last_used_at: typeof tag.last_used_at === "string" ? tag.last_used_at : null,
      };
    });
    // The name the route sends (server v0.77.0+), else the cache or one
    // MCP lookup, only after the REST call so its error is the one a
    // caller sees. An empty name falls back too, as Python's `or` does.
    let contextName: string;
    if (typeof record.context_name === "string" && record.context_name !== "") {
      contextName = record.context_name;
      this.contextNames.set(record.context_id.toLowerCase(), contextName);
    } else {
      contextName = await this.contextNameFor(record.context_id);
    }
    const result: ToolResult = {
      status: "success",
      context_id: record.context_id,
      context_name: contextName,
      tags,
      total: record.total,
    };
    return result as unknown as ListTagsResponse;
  }

  /**
   * A context's name, from the cache or from one `list_tags` call.
   *
   * `list_tags`, not `get_context_info`: it checks access exactly as the
   * REST tags route does, where `get_context_info` also applies an API
   * key's workspace scope and agent bindings and so can refuse a context
   * the route serves. It is also exempt from the MCP daily limit, and with
   * `limit: 1` it carries one tag.
   */
  private async contextNameFor(contextId: string): Promise<string> {
    const key = contextId.toLowerCase();
    const cached = this.contextNames.get(key);
    if (cached !== undefined) {
      return cached;
    }
    const result = await this.callToolChecked("list_tags", { context_id: contextId, limit: 1 });
    const name = result.context_name;
    if (typeof name !== "string") {
      throw new KaguraConnectionError("Unexpected list_tags response: missing 'context_name'.");
    }
    this.contextNames.set(key, name);
    return name;
  }

  /** Keep the context name an MCP `list_tags` result carries. */
  private rememberContextName(result: ToolResult): void {
    if (typeof result.context_id === "string" && typeof result.context_name === "string") {
      this.contextNames.set(result.context_id.toLowerCase(), result.context_name);
    }
  }

  /**
   * Call tools/list to get available MCP tool definitions (names,
   * descriptions, parameter schemas): the view the MCP URL's query selects
   * (`core` for a bare URL on memory-cloud 0.93.0+). The `?profile=google`
   * / `?profile=microsoft` views (v0.158.0+) list `core` without
   * `describe_tools` and `guide`, and {@link describeTools} / {@link guide}
   * answer `unknown_tool` there.
   *
   * With `?strict=1` on the URL (v0.229.0+, memory-cloud#3363) this list is
   * also what the connection may call: every other tool is refused
   * ({@link KaguraPermissionError}, `details.error_code`
   * `"MCP-STRICT-001"`), so a method of this client whose tool is not listed
   * fails there. A `strict` value other than `1` or `0` fails this call
   * (JSON-RPC `-32602`) and refuses every tool. An older server ignores the
   * parameter.
   *
   * The result is read as the Python SDK's `ToolListResponse` reads it:
   * `tools` a list of objects, each passed through unread, and a result
   * without `tools` lists none.
   *
   * @throws KaguraResponseError The result is not a `tools/list` result —
   *   not an object (`"result": null`), or `tools` not a list of objects
   *   (operation `KaguraClient.get_tool_definitions`, Python's).
   */
  async getToolDefinitions(): Promise<Record<string, unknown>[]> {
    const result = await this.jsonRpcResult("tools/list", {});
    const r = new ResponseReader("KaguraClient.get_tool_definitions", "ToolListResponse");
    const listing = r.object(result);
    const tools =
      listing === null
        ? []
        : r.list(
            listing,
            "tools",
            (value, at) => {
              if (typeof value === "object" && value !== null && !Array.isArray(value)) {
                return value as Record<string, unknown>;
              }
              r.issue(at, "Input should be a valid dictionary");
              return {};
            },
            { default: [] },
          );
    r.check();
    return tools;
  }

  /** Neural graph traversal from a seed memory. */
  async explore(options: {
    contextId: string;
    memoryId: string;
    /** Maximum traversal depth (1-5, default 2). */
    depth?: number;
    /** Minimum edge weight threshold (default 0.05). */
    minWeight?: number;
  }): Promise<ToolResult> {
    return this.callToolChecked("explore", {
      context_id: options.contextId,
      memory_id: options.memoryId,
      depth: options.depth ?? 2,
      min_weight: options.minWeight ?? 0.05,
    });
  }

  /**
   * Get full memory details. Memory data is in `result.memory`, whose
   * `version` (v0.113.0+) is the `expectedVersion` to pass to
   * {@link updateMemory} and whose `observed_at` (v0.127.0+) says when the
   * fact held. `measurement_count` (v0.230.0+, memory-cloud#3372) says how
   * many numbers are stored with it, when there are any.
   *
   * Since memory-cloud v0.78.0 (#1685) the reply is bounded (20,000
   * characters by default, `maxChars` up to 100,000): `content` that does
   * not fit comes back sliced with `content_truncated` /
   * `content_next_offset`, and a `details` / `context` / links field that
   * does not fit is left out with `<field>_omitted` and
   * `<field>_total_chars` — never cut silently. Page the rest with
   * `contentOffset`, `detailsOffset` or `contextOffset`; see
   * {@link ReferenceMemory}. `version`, the offsets, `fields` and
   * `maxChars` are sent only when set. From v0.82.0 a server refuses an
   * argument it does not declare ({@link KaguraError}, code
   * `invalid_argument`); one before v0.82.0 ignores it.
   *
   * A call without an offset counts as a read in the memory's access
   * stats; a continuation counts only when it is the session's first read
   * of the memory (v0.122.0+, #2139).
   *
   * A live `supersede_candidate` carries `acceptance` (v0.137.0+, #2427):
   * whether {@link updateMemory}'s `acceptSupersedeCandidate` would go
   * through, and when not, why — see `SupersedeAcceptance`.
   *
   * @throws Error before any request if `version` is not an integer ≥ 1;
   *   if an offset is not an integer ≥ 0, or more than one is given; if
   *   `fields` is not a list of `"content"`, `"details"`, `"context"`,
   *   `"links"`, or leaves out the field an offset pages; or if `maxChars`
   *   is not an integer in [10,000, 100,000]. A boolean is no integer, as
   *   on the server. More than one offset is refused before any offset's
   *   range is checked.
   * @throws KaguraResponseError when the reply's `status` is not a string
   *   or its `memory` not an object.
   */
  async reference(options: ReferenceOptions): Promise<ReferenceResponse> {
    // Every check first; the arguments are built only for a call that goes out.
    const version = isSet(options.version) ? validateIntRange("version", options.version, 1) : undefined;
    const offsets = (
      [
        ["content", "contentOffset", "content_offset"],
        ["details", "detailsOffset", "details_offset"],
        ["context", "contextOffset", "context_offset"],
      ] as const
    ).filter(([, option]) => isSet(options[option]));
    if (offsets.length > 1) {
      throw new Error(`Pass only one of contentOffset, detailsOffset, contextOffset per call, got ${offsets.map(([, option]) => option).join(", ")}`);
    }
    const paged = offsets[0];
    const offset = paged === undefined ? undefined : validateIntRange(paged[1], options[paged[1]], 0);
    let fields: ReferenceField[] | undefined;
    if (isSet(options.fields)) {
      const given: unknown = options.fields;
      if (!Array.isArray(given) || given.some((field) => !REFERENCE_FIELDS.includes(field as ReferenceField))) {
        throw new Error(`fields must be a list of: ${REFERENCE_FIELDS.join(", ")}, got ${pyRepr(given)}`);
      }
      if (paged !== undefined && !given.includes(paged[0])) {
        throw new Error(`${paged[1]} needs '${paged[0]}' in fields`);
      }
      fields = given as ReferenceField[];
    }
    const maxChars = isSet(options.maxChars) ? validateMaxChars(options.maxChars) : undefined;

    const args: Record<string, unknown> = {
      context_id: options.contextId,
      memory_id: options.memoryId,
    };
    if (version !== undefined) {
      args.version = version;
    }
    if (paged !== undefined) {
      args[paged[2]] = offset;
    }
    if (fields !== undefined) {
      args.fields = fields;
    }
    if (maxChars !== undefined) {
      args.max_chars = maxChars;
    }
    const result = await this.callToolChecked("reference", args);
    checkReferenceReply(result);
    return result as ReferenceResponse;
  }

  /**
   * Update an existing memory in-place (memoryId) or upsert by external
   * ID (externalId — requires summary, content, and type).
   *
   * Reject a `supersede_candidate` the server suggested with
   * `updateMemory({ memoryId, dismissSupersedeCandidate: true })`, or
   * accept it with `updateMemory({ memoryId, acceptSupersedeCandidate: true })`
   * (memory-cloud v0.126.0+). Edit only some tags or details keys with
   * `addTags` / `removeTags` / `detailsPatch` (v0.140.0+), and guard the
   * edit with `expectedVersion` (v0.113.0+).
   *
   * `toolTrigger` and the options from `observedAt` on are sent only when
   * set, so a server that predates one never sees it. From memory-cloud
   * v0.82.0 a server refuses an argument it does not declare
   * ({@link KaguraError}, code `invalid_argument`); one before v0.82.0
   * ignores it — an `addTags` / `detailsPatch` edit then changes nothing,
   * and `expectedVersion` guards nothing. The reply's `version` tells them
   * apart: a server that read the arguments sends it. `plan_headroom`
   * (memory-cloud v0.142.0+, #2615) comes, and is read fail-open, as on
   * {@link remember}.
   *
   * An in-place edit (`memoryId`) edits the memory in the context it is
   * in, which can differ from `contextId`; from memory-cloud v0.211.0
   * (#3237) the reply's `context_*` fields name that context (with
   * `context_id` alone when its name could not be read afterwards; see
   * {@link UpdateMemoryResult}). An older server named the call's context.
   * An upsert (`externalId`) writes into the call's context and names it.
   *
   * Check `supersede_candidate.acceptance` before an accept — on the
   * {@link reference} reply (v0.137.0+) or the {@link recall} row
   * (v0.142.0+, #2508): `allowed: false` says why it would be refused.
   * Only the accept checks the direction (a candidate written after its
   * carrier is refused, `newer_candidate`); {@link createEdge} and
   * {@link updateEdge} apply no direction check — their caller owns it,
   * source newer and target older.
   *
   * @throws Error before any request, mirroring the server's
   *   `validation_error`: unless exactly one of memoryId/externalId is
   *   provided; `externalId` with `dismissSupersedeCandidate`,
   *   `acceptSupersedeCandidate`, `expectedVersion`, `addTags`,
   *   `removeTags` or `detailsPatch`; `tags` with `addTags` / `removeTags`,
   *   or `details` with `detailsPatch`; both supersede flags; the accept
   *   with any field edit (`toolTrigger` and `observedAt` included);
   *   `expectedVersion` that is not an integer ≥ 1; `observedAt` in a form
   *   the server refuses, or disagreeing with `details` / `detailsPatch`;
   *   `toolTrigger` beside a `tool_trigger` key where it would be merged;
   *   or `tags` / `addTags` over 50 tags or with a tag over 100 characters.
   * @throws KaguraVersionConflictError when `expectedVersion` is not the
   *   memory's version; nothing was written. Its `currentVersion` is the
   *   version to resend with, after reading the memory again.
   * @throws KaguraError with `code` `"edge_exists"` when an accept meets a
   *   different declared edge between the pair (`details.existing_edge`;
   *   nothing written), or `"validation_error"` for an accept with no live
   *   suggestion.
   * @throws KaguraError with `code` `"target_superseded"` when an accept's
   *   candidate is already replaced (memory-cloud v0.207.0+, #3210; nothing
   *   written): `details.target_superseded_by` names the current memory
   *   when the caller may see it, `details.already_current: true` says this
   *   memory already heads that chain, and `help` says which edge to create
   *   or to dismiss the suggestion. `"supersede_target_busy"` is
   *   `retryable`: another write holds the candidate, so send the same call
   *   again in a moment.
   */
  async updateMemory(options: UpdateMemoryOptions): Promise<UpdateMemoryResult> {
    const { details, detailsPatch, observed, expectedVersion } = checkUpdateMemoryOptions(options, argNamesOf(options));

    const args: Record<string, unknown> = { context_id: options.contextId };
    if (options.memoryId !== undefined) {
      args.memory_id = options.memoryId;
    }
    if (options.externalId !== undefined) {
      args.external_id = options.externalId;
    }
    if (options.summary !== undefined) {
      args.summary = options.summary;
    }
    if (options.content !== undefined) {
      args.content = options.content;
    }
    if (options.type !== undefined) {
      args.type = options.type;
    }
    if (options.importance !== undefined) {
      args.importance = options.importance;
    }
    if (options.tags !== undefined) {
      args.tags = options.tags;
    }
    if (options.contextSummary !== undefined) {
      args.context_summary = options.contextSummary;
    }
    if (details !== undefined) {
      args.details = details;
    }
    if (options.deliveryMode !== undefined) {
      args.delivery_mode = options.deliveryMode;
    }
    if (options.dismissSupersedeCandidate) {
      args.dismiss_supersede_candidate = true;
    }
    if (isSet(options.addTags)) {
      args.add_tags = options.addTags;
    }
    if (isSet(options.removeTags)) {
      args.remove_tags = options.removeTags;
    }
    if (isSet(detailsPatch)) {
      args.details_patch = detailsPatch;
    }
    if (observed !== undefined) {
      args.observed_at = observed;
    }
    if (expectedVersion !== undefined) {
      args.expected_version = expectedVersion;
    }
    if (options.acceptSupersedeCandidate) {
      args.accept_supersede_candidate = true;
    }
    if (options.verbose) {
      args.verbose = true;
    }
    // The reply as sent, as Python returns its dict: `UpdateMemoryResult`
    // types every key optional, since `{}` (an empty tool result) comes back too.
    return withReadableFailOpenList(
      await this.callToolChecked("update_memory", args),
      "plan_headroom",
      PLAN_HEADROOM_NOTICE,
      "update_memory",
    ) as UpdateMemoryResult;
  }

  /**
   * Soft-delete memories by a specific memoryId, a list of memoryIds or a
   * search query. The rows are kept until the deployment's cleanup window
   * passes (`CLEANUP_DELETED_MEMORIES_RETENTION_DAYS`, default 30 days;
   * Sleep retention can purge sooner, and `0` turns the sweep off). Until
   * then {@link restoreMemory} brings one back by its id (memory-cloud
   * v0.208.0+, #3216), without its graph edges; an older server has no way
   * back through the API. From v0.208.0 a reply that deleted something
   * carries `help` naming `restore_memory`.
   *
   * The silent skip is per target, for a caller who may write to the
   * workspace: a target that caller may not delete, or one already gone,
   * is skipped rather than refused. Since server v0.74.0 that includes
   * every tool guardrail when the caller is below context editor or on an
   * agent credential. Check `deleted_count`, which can be 0 even for an
   * explicit `memoryId`.
   *
   * A caller who may not write to the workspace at all is refused before
   * any target is looked at, so nothing is skipped silently for it.
   *
   * `memoryIds` (memory-cloud v0.117.0+, #2127) forgets 1-50 distinct ids
   * in one call, each exactly as `memoryId` would and committed on its
   * own, and returns a {@link ForgetBatchResult} with one row per id
   * (`deleted` / `skipped` / `error`). The ids share one time budget (the
   * server's `forget` timeout, v0.118.0+, #2191): an id it did not reach is
   * an `error` row with `error: "not_attempted"` — resend those. `k` is
   * not sent in this mode. An older server refuses the argument
   * (`invalid_argument`, v0.82.0+). Since memory-cloud v0.113.0 (#2044)
   * either reply adds `session_id` when the request has a session (for
   * {@link changesSince} / {@link rollbackSession}).
   *
   * The reply's `context_id` / `context_name` name the context the deleted
   * memory lived in (memory-cloud v0.209.0+, #3224; an older server named
   * the call's context). With `memoryIds` each deleted row carries its own
   * pair, and the top-level pair is `null` when the deletions were in
   * several contexts. `contextId` does not filter a by-id delete: from
   * v0.211.0 (#3235) a deletion from another context carries
   * `context_mismatch` (`{ call_context_id, call_context_name }`, see
   * {@link ForgetContextMismatch}) naming the call's context — next to
   * `context_name` with `memoryId`, on each such deleted row with
   * `memoryIds` (never on a skipped row, never at the top level). It is
   * informational; the memory is deleted either way. The single form's
   * reply is returned unchecked, as {@link ForgetResult}.
   *
   * @throws KaguraPermissionError for a workspace viewer, which has
   *   read-only access (`requiredRole: "member"`).
   * @throws Error before any request: neither `memoryId`, `query` nor
   *   `memoryIds` is provided; or `memoryIds` comes with `memoryId`,
   *   `query` or `k`, is not a list of 1-50 strings, holds an id that is
   *   not a UUID or the same id twice.
   * @throws KaguraError with `code` `"batch_failed"` when every one of
   *   `memoryIds` failed, the rows in `details.results`.
   * @throws KaguraResponseError when a `memoryIds` reply does not match
   *   the model (`operation` `"forget"`).
   */
  async forget(options: ForgetByIdsOptions): Promise<ForgetBatchResult>;
  async forget(options: ForgetOptions): Promise<ForgetResult>;
  async forget(options: ForgetOptions | ForgetByIdsOptions): Promise<ForgetResult | ForgetBatchResult>;
  async forget(options: ForgetOptions | ForgetByIdsOptions): Promise<ForgetResult | ForgetBatchResult> {
    if (isSet(options.memoryIds)) {
      const label = (camel: string) => optionLabel(options, camel);
      if (options.memoryId || options.query) {
        throw new Error(`Provide exactly one of ${label("memoryId")}, ${label("memoryIds")} or query`);
      }
      if (isSet(options.k)) {
        throw new Error(`k applies to query mode only, not to ${label("memoryIds")}`);
      }
      const result = await this.callToolChecked("forget", {
        context_id: options.contextId,
        memory_ids: checkedMemoryIds(options.memoryIds, label("memoryIds")),
      });
      const read = readModel(result, FORGET_BATCH_RESULT, "forget");
      return retainModelDump(result, FORGET_BATCH_RESULT, read) as unknown as ForgetBatchResult;
    }
    if (!options.memoryId && !options.query) {
      throw new Error("Provide either memoryId or query");
    }
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (options.memoryId) {
      args.memory_id = options.memoryId;
    }
    if (options.query) {
      args.query = options.query;
      args.k = options.k ?? 10;
    }
    return this.callToolChecked("forget", args);
  }

  /**
   * Bring back one memory {@link forget} deleted (memory-cloud v0.208.0+,
   * memory-cloud#3216), until the deployment's cleanup purge removes it
   * (`CLEANUP_DELETED_MEMORIES_RETENTION_DAYS`, 30 days by default).
   *
   * Calls the `restore_memory` MCP tool. The memory counts against the
   * plan's memory limit again and is searchable once re-embedded. Its graph
   * edges do not come back: an older memory it superseded shows in recall
   * beside it again, as does this one if a newer memory superseded it;
   * relink with `createEdge` (`help` names the call). `changesSince` lists
   * the restore as a `restored` event.
   *
   * `contextId` is a filter, sent only when set: omitted, the memory is
   * restored in whichever context it lives (the reply's `context_id` /
   * `context_name` name it), since `forget` deletes by id in any context.
   * No default context is ever filled in. `restored: false` means the
   * memory was not deleted and nothing changed; it is a normal reply.
   *
   * The REST twin `POST /api/v1/memory/{memory_id}/restore` is not wrapped.
   *
   * @throws Error before any request if `memoryId` is not a string or not a
   *   UUID as Python's `uuid.UUID` reads it, so one padded with whitespace
   *   is refused (as `forget({ memoryIds })` checks each id). It is sent as
   *   given.
   * @throws KaguraNotFoundError for `memory_not_found`: no such memory, the
   *   caller may not see or change it, it is outside the given `contextId`,
   *   or the purge removed it (`changesSince` lists the ids `forget`
   *   deleted, kind `forgotten`).
   * @throws KaguraError with `code` `"not_restorable"` and
   *   `details.reason`, the memory was removed another way:
   *   `merged_by_sleep` (undo the Sleep run with {@link rollbackSleepRun}),
   *   `resource_row`, `author_erased`, `rolled_back` (by
   *   {@link rollbackSession}), `replaced` (a newer memory with the same
   *   `external_id`), `turn_not_private` or `not_forgotten`.
   * @throws KaguraQuotaError at the plan's memory limit (`quotaType`
   *   `memories`), or for a stored conversation turn when the stored-turn
   *   pool is full (`quotaType` `turn_memories`).
   * @throws KaguraPermissionError for a workspace viewer, or a tool
   *   guardrail below context editor.
   * @throws KaguraError with `code` `"validation_error"` for a tool
   *   guardrail restored with an agent-bound key.
   * @throws KaguraError with `code` `"unknown_tool"` on a server before
   *   v0.208.0, which has no such tool.
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"restore_memory"`).
   */
  async restoreMemory(options: RestoreMemoryOptions): Promise<RestoreMemoryResult> {
    const memoryId: unknown = options.memoryId;
    const name = optionLabel(options, "memoryId");
    if (typeof memoryId !== "string") {
      throw new Error(`${name} must be a string, got ${memoryId === null ? "null" : typeof memoryId}`);
    }
    // As forget({ memoryIds }): the server parses it as a UUID
    // (invalid_memory_id_format), as Python's uuid.UUID reads it, untrimmed.
    // Sent as given.
    if (uuidOrNone(memoryId) === null) {
      throw new Error(`${name} is not a memory UUID: ${JSON.stringify(memoryId)}`);
    }
    const args: Record<string, unknown> = { memory_id: memoryId };
    if (isSet(options.contextId)) {
      args.context_id = options.contextId;
    }
    const result = await this.callToolChecked("restore_memory", args);
    const read = readModel(result, RESTORE_MEMORY_RESULT, "restore_memory");
    return retainModelDump(result, RESTORE_MEMORY_RESULT, read) as unknown as RestoreMemoryResult;
  }

  /**
   * Create a new context in the workspace selected by the MCP connection.
   *
   * Checks the workspace's context limit first, with a one-row
   * {@link listContexts} page, and throws without calling `create_context`
   * when `can_create` is false — unless `limit` is 0, which is how the server reports that it could
   * not read the quota; `create_context` then decides.
   * The SDK pre-check error carries `quotaType: "contexts"` with
   * `current` / `limit`. When `can_create` is
   * false and `count` is below `limit`, `current` is `null` and the message
   * says the workspace is at its limit and that contexts the caller cannot
   * see count toward it. On v0.170.0+
   * a reported `current` can be a lower bound because `count` is visibility-based.
   * `gate` and the plan fields stay `null` because `list_contexts` omits
   * them. A concurrent create can still exhaust the quota after the
   * pre-check, in which case the server may identify the plan that lifts it.
   *
   * @throws KaguraQuotaError when the workspace context limit is reached.
   * @throws KaguraFeatureNotAvailableError for a shared context (`isPrivate: false`) on a
   *   plan without `shared_contexts` (server v0.75.0+).
   */
  async createContext(options: CreateContextOptions): Promise<ToolResult> {
    // Pre-check quota. Match the Python falsy check `not
    // contexts.get("can_create", True)` exactly: `dict.get` substitutes the
    // default ONLY when the key is absent, so a present null/0/""/false
    // (server schema drift, #183) must pass through and be negated as
    // "cannot create" — a nullish-coalescing `?? true` would wrongly treat
    // a present `null` as "can create". count / limit / can_create do not
    // depend on the page, so one row is enough (an older server ignores
    // `limit` and sends every context, as before).
    const contexts = await this.listContexts({ limit: 1 });
    const canCreate = "can_create" in contexts ? contexts.can_create : true;
    // `limit: 0` with `can_create: false` is how list_contexts reports a
    // failed quota lookup (every plan allows at least one context), so the
    // server's own check decides then, as in the Python SDK.
    if (!canCreate && contexts.limit !== 0) {
      // Coerce missing/null count/limit to "?" so schema drift never
      // produces "null/null" in the message; a real 0 is preserved.
      const count = contexts.count ?? null;
      const limit = contexts.limit ?? null;
      // A full workspace with fewer visible contexts than its cap (v0.170.0+).
      const usageUnknown = typeof count === "number" && typeof limit === "number" && count < limit;
      // The Python SDK 0.48.0's words for each case (#347 there).
      const message = usageUnknown
        ? `This workspace is at its limit of ${limit} contexts; contexts you cannot see (for example ` +
          "ones private to other members) count toward it. Delete unused contexts or upgrade the plan."
        : `Context limit reached (${count === null ? "?" : String(count)}/` +
          `${limit === null ? "?" : String(limit)}). Delete unused contexts or upgrade your plan.`;
      throw new KaguraQuotaError(
        message,
        null,
        {
          quotaType: "contexts",
          current: typeof count === "number" && !usageUnknown ? count : null,
          limit: typeof limit === "number" ? limit : null,
        },
      );
    }

    const args: Record<string, unknown> = {
      name: options.name,
      is_private: options.isPrivate ?? true,
    };
    if (options.displayName !== undefined) {
      args.display_name = options.displayName;
    }
    if (options.description !== undefined) {
      args.description = options.description;
    }
    if (options.summary !== undefined) {
      args.summary = options.summary;
    }
    if (options.usageGuide !== undefined) {
      args.usage_guide = options.usageGuide;
    }
    // `resourceId` is deliberately not sent: create_context does not read
    // it (#47). See CreateContextOptions.resourceId.
    if (options.embeddingModel !== undefined) {
      args.embedding_model = options.embeddingModel;
    }
    return this.callToolChecked("create_context", args);
  }

  /** Soft-delete a context and all its memories. */
  async deleteContext(contextId: string): Promise<ToolResult> {
    return this.callToolChecked("delete_context", { context_id: contextId });
  }

  /**
   * Update an existing context's settings.
   *
   * `storeTurns: false` (memory-cloud v0.193.0+, #3091) turns stored
   * conversation turns off; the success carries no `store_turns` block
   * then. Turning them on is not possible here: from v0.195.0 (#3104) only
   * a person in the web UI does it.
   *
   * On a context a connected feed manages, a server from v0.229.0
   * (memory-cloud#3367) refuses every field, `storeTurns: false` included,
   * before anything changes; an older one wrote the change.
   *
   * @throws Error before any request when `storeTurns` is `true`.
   * @throws KaguraError with `code` `"conflict"` and
   *   `details.management_mode` on a feed-managed context (v0.229.0+).
   * @throws KaguraError with `code` `"conflict"` and `details.reason` for
   *   making public / giving a resource id to a context that stores turns
   *   or still holds stored turns (`store_turns_on`, `stored_turns_remain`).
   * @throws KaguraPermissionError when the caller may not change
   *   `store_turns` (not the owner, an agent credential).
   */
  async updateContext(options: UpdateContextOptions): Promise<ToolResult> {
    if ((options.storeTurns as unknown) === true) {
      throw new Error(
        "storeTurns: true is not supported: a person turns stored conversation turns on in the web UI " +
          "(memory-cloud v0.195.0+); storeTurns: false turns them off",
      );
    }
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (options.displayName !== undefined) {
      args.display_name = options.displayName;
    }
    if (options.description !== undefined) {
      args.description = options.description;
    }
    if (options.summary !== undefined) {
      args.summary = options.summary;
    }
    if (options.usageGuide !== undefined) {
      args.usage_guide = options.usageGuide;
    }
    if (options.resourceId !== undefined) {
      args.resource_id = options.resourceId;
    }
    if (options.isPublic !== undefined) {
      args.is_public = options.isPublic;
    }
    if (options.isLocked !== undefined) {
      args.is_locked = options.isLocked;
    }
    if (isSet(options.storeTurns)) {
      args.store_turns = options.storeTurns;
    }
    return this.callToolChecked("update_context", args);
  }

  /**
   * Atomically create Context + Resource entity + ingestion token in a
   * single server-side transaction. The returned `token` is plaintext and
   * shown once.
   *
   * Plan-gated on the `resources` feature (server v0.68.0+): a plan
   * without it is refused with nothing created.
   *
   * The context is named `name`, or `resourceId` when `name` is omitted:
   * the server requires a name and refuses the call without one.
   *
   * @throws KaguraFeatureNotAvailableError when the plan lacks `resources`;
   *   `requiredPlanDisplay` names the plan that has it.
   * @throws KaguraQuotaError at the workspace's context or token cap.
   */
  async setupResource(options: SetupResourceOptions): Promise<ToolResult> {
    // `summary` is deliberately not sent: setup_resource has none (#47).
    // See SetupResourceOptions.summary.
    const args: Record<string, unknown> = {
      resource_id: options.resourceId,
      name: options.name ?? options.resourceId,
      quota_events_per_hour: options.quotaEventsPerHour ?? 1000,
    };
    if (options.description !== undefined) {
      args.description = options.description;
    }
    return this.callToolChecked("setup_resource", args);
  }

  /**
   * Copy every memory of one context into another. Both contexts must use
   * the same embedding model and belong to the same workspace.
   *
   * The reply comes back as sent; `merged` counts the memories. From
   * memory-cloud v0.225.0 (memory-cloud#3345) the measurements are copied
   * too, those stored with a memory under its copy, and
   * `merged_observations` counts them (absent from an older server, which
   * copies none). `remember`'s idempotency keys are not copied, and a second
   * merge copies everything again.
   *
   * @throws Error if sourceId and targetId are the same.
   */
  async mergeContexts(options: {
    sourceId: string;
    targetId: string;
    /** Soft-delete the source context after merge. */
    deleteSource?: boolean;
  }): Promise<ToolResult> {
    if (options.sourceId === options.targetId) {
      throw new Error("sourceId and targetId must be different");
    }
    const args: Record<string, unknown> = {
      source_context_id: options.sourceId,
      target_context_id: options.targetId,
    };
    if (options.deleteSource) {
      args.delete_source = true;
    }
    return this.callToolChecked("merge_contexts", args);
  }

  /**
   * List neural memory edges connected to a memory (outgoing and
   * incoming, deduplicated, heaviest first).
   *
   * Note: the server applies `limit` to outgoing AND incoming queries
   * independently, so the practical maximum returned is `2 * limit`
   * minus dedup overlap.
   *
   * Since memory-cloud v0.82.0 (#1743) each direction is cut at `limit`
   * edges (50 unless set, at most 200). The tool takes no cursor: when a
   * direction held more, its `outgoing_has_more` / `incoming_has_more`
   * flag is set, which this list cannot carry. When the cut came from the
   * server's default (no `limit`) or its 200 clamp, not from the `limit`
   * passed, the client logs a warning through
   * {@link KaguraClientOptions.warn} (default `console.warn`), as the
   * Python SDK logs one on its `kagura_memory` logger. Raise `limit` to get more of
   * them, or raise `minWeight` / narrow `edgeTypes` so the ones that
   * matter fit.
   */
  async listEdges(options: {
    contextId: string;
    memoryId: string;
    /**
     * Minimum edge weight (0.0-3.0, default 0.0). Always sent: since
     * memory-cloud v0.117.0 (#2127) the server's own default is 0.05,
     * which hides weak automatic edges, while this method keeps sending
     * `0.0` (every edge), as on every earlier server.
     */
    minWeight?: number;
    /** Restrict to these edge types; omit for all. */
    edgeTypes?: string[];
    /**
     * Maximum edges per direction (the server clamps it to 1-200). Omit
     * for the server's default: 50 per direction since v0.82.0, no limit
     * before.
     */
    limit?: number;
  }): Promise<Edge[]> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      memory_id: options.memoryId,
      min_weight: options.minWeight ?? 0.0,
    };
    if (options.edgeTypes !== undefined) {
      args.edge_types = options.edgeTypes;
    }
    if (options.limit !== undefined) {
      args.limit = options.limit;
    }
    const result = await this.callToolChecked("list_edges", args);
    const edges = Array.isArray(result.edges) ? (result.edges as unknown as Edge[]) : [];
    const cut = (["outgoing", "incoming"] as const).filter((d) => result[`${d}_has_more`] === true);
    // A cut at the caller's own limit is what they asked for: warn only when
    // the server's default or its clamp made it.
    if (cut.length > 0 && (options.limit === undefined || options.limit > LIST_EDGES_MAX_LIMIT)) {
      this.warn(
        `list_edges returned ${edges.length} edges of memory ${options.memoryId}, but more ` +
          `${cut.join(" and ")} edges exist past the per-direction limit: raise limit (max 200), ` +
          "or narrow with min_weight / edge_types",
      );
    }
    return edges;
  }

  /**
   * Create or upsert a neural memory edge from source to target.
   *
   * The server uses `(user_id, source_id, target_id)` as a unique key
   * with max-weight UPSERT semantics — not a pure INSERT.
   *
   * No direction check (memory-cloud #2427): for a `"supersedes"` edge the
   * caller owns the direction, source newer and target older. Only
   * `updateMemory({ acceptSupersedeCandidate: true })` refuses a candidate
   * written after the memory carrying it.
   *
   * @throws Error if sourceId === targetId (self-loops are rejected).
   */
  async createEdge(options: {
    contextId: string;
    sourceId: string;
    targetId: string;
    /** Edge type label (default "related_to"). */
    edgeType?: string;
    /** Edge weight in [0.0, 3.0] (default 0.5). */
    weight?: number;
    /** Edge confidence in [0.0, 1.0] (default 1.0). */
    confidence?: number;
  }): Promise<Edge> {
    if (options.sourceId === options.targetId) {
      throw new Error("sourceId and targetId must be different (self-loops are not allowed)");
    }
    const result = await this.callToolChecked("create_edge", {
      context_id: options.contextId,
      source_id: options.sourceId,
      target_id: options.targetId,
      edge_type: options.edgeType ?? "related_to",
      weight: options.weight ?? 0.5,
      confidence: options.confidence ?? 1.0,
    });
    return (result.edge ?? result) as unknown as Edge;
  }

  /**
   * Update an existing edge's weight and/or edge type, identified by the
   * `(sourceId, targetId)` pair. Omit a field to leave it unchanged. Like
   * {@link createEdge}, it applies no direction check to a `"supersedes"`
   * edge.
   */
  async updateEdge(options: {
    contextId: string;
    sourceId: string;
    targetId: string;
    /** New edge weight in [0.0, 3.0]; omit to keep. */
    weight?: number;
    /** New edge type label; omit to keep. */
    edgeType?: string;
  }): Promise<Edge> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      source_id: options.sourceId,
      target_id: options.targetId,
    };
    if (options.weight !== undefined) {
      args.weight = options.weight;
    }
    if (options.edgeType !== undefined) {
      args.edge_type = options.edgeType;
    }
    const result = await this.callToolChecked("update_edge", args);
    return (result.edge ?? result) as unknown as Edge;
  }

  /**
   * Delete the edge between sourceId and targetId. Returns true once the
   * server confirms deletion.
   */
  async deleteEdge(options: {
    contextId: string;
    sourceId: string;
    targetId: string;
  }): Promise<boolean> {
    const result = await this.callToolChecked("delete_edge", {
      context_id: options.contextId,
      source_id: options.sourceId,
      target_id: options.targetId,
    });
    // The server confirms a delete with {"status": "success"} and NO
    // "deleted" key; a missing edge raises above. So reaching here means
    // deletion was confirmed — the default true is load-bearing.
    return result.deleted === undefined ? true : Boolean(result.deleted);
  }

  /**
   * Get workspace usage and quota limits.
   *
   * `capacity_lock` is `null` unless the workspace is over its Free
   * capacity (memory-cloud v0.99.0+), and absent on older servers; while
   * it is set, search and saving throw {@link KaguraCapacityLockedError}.
   *
   * @throws KaguraResponseError when `capacity_lock` does not read as the
   *   Python SDK's `CapacityLock`.
   */
  async getUsage(): Promise<UsageInfo> {
    const result = await this.callToolChecked("get_usage", {});
    return readUsageInfo(result);
  }

  /** Get context information, usage guidelines, and search config. */
  async getContextInfo(options: {
    contextId: string;
    /** Include memory count breakdown (default true). */
    includeDetails?: boolean;
  }): Promise<ContextInfo> {
    const result = await this.callToolChecked("get_context_info", {
      context_id: options.contextId,
      include_details: options.includeDetails ?? true,
    });
    return result as unknown as ContextInfo;
  }

  /**
   * Read a context's `store_turns` setting (memory-cloud v0.193.0+, #3091):
   * REST `GET /api/v1/contexts/{id}/store-turns`, read access to the
   * context. Returns whether it is on and in effect (`send`), the retention
   * periods, the count of stored turns and, from memory-cloud v0.194.0,
   * how many of them the user-fact mark has not judged yet
   * (`unjudged_count`) and how long such a turn is held past the period
   * (`unjudged_hold_days`), whether this caller could turn it on now
   * (`can_change` / `disabled_reason`; from v0.195.0 an API key or OAuth
   * token that otherwise could reads `disabled_reason` `"web_session"`)
   * or off (`can_turn_off`, v0.195.0+), and the notice with its version
   * ({@link StoreTurns}). For the per-session check of a client that
   * sends turns, read `context.store_turns` of {@link getContextInfo} or
   * {@link bootstrap} instead.
   *
   * @throws KaguraNotFoundError when the context does not exist or the
   *   caller cannot reach it; a server before v0.193.0 has no such route
   *   and answers the same 404.
   * @throws KaguraResponseError when the body is not a `StoreTurns`
   *   (operation `KaguraClient.get_store_turns`).
   */
  async getStoreTurns(contextId: string): Promise<StoreTurns> {
    return this.storeTurnsRequest("GET", contextId, "KaguraClient.get_store_turns");
  }

  /**
   * Turn a context's `store_turns` setting off or change its retention
   * period (memory-cloud v0.193.0+, #3091): REST `PUT
   * /api/v1/contexts/{id}/store-turns`, with a user credential (an agent
   * credential is refused). Only the options given are sent;
   * `turnRetentionDays: null` is sent as `null` (the reset), `undefined` is
   * not sent. Returns the setting after the change.
   *
   * `enabled: false` turns it off and deletes nothing; from v0.195.0
   * (#3104) the creator of the private context may do it whatever their
   * workspace role, also while the workspace is over its capacity
   * (`can_turn_off` on {@link getStoreTurns}). The retention period takes
   * the context owner or a workspace owner/admin. Turning the setting on is
   * not possible with an API key or an OAuth access token from v0.195.0
   * (a person does it in the web UI), so this method does not offer it.
   *
   * @throws Error before any request: neither `enabled` nor
   *   `turnRetentionDays` is given, `enabled` is `true`, or
   *   `turnRetentionDays` is not a whole number from 1 to 365 (or `null`).
   * @throws KaguraPermissionError when the caller may not change it (not
   *   the owner, an agent credential; `403`).
   * @throws KaguraNotFoundError when the context does not exist or the
   *   caller cannot reach it, and on a server before v0.193.0.
   */
  async setStoreTurns(options: SetStoreTurnsOptions): Promise<StoreTurns> {
    if ((options.enabled as unknown) === true) {
      throw new Error(
        "enabled: true is not supported: a person turns stored conversation turns on in the web UI " +
          "(memory-cloud v0.195.0+); enabled: false turns them off",
      );
    }
    const body: Record<string, unknown> = {};
    if (isSet(options.enabled)) {
      body.enabled = options.enabled;
    }
    if (options.turnRetentionDays !== undefined) {
      const days = options.turnRetentionDays;
      if (days !== null && !(Number.isInteger(days) && days >= 1 && days <= 365)) {
        throw new Error(`turnRetentionDays must be a whole number from 1 to 365, or null; got ${pyRepr(days)}`);
      }
      body.turn_retention_days = days;
    }
    if (!("enabled" in body) && !("turn_retention_days" in body)) {
      throw new Error("setStoreTurns needs enabled, turnRetentionDays or both");
    }
    return this.storeTurnsRequest("PUT", options.contextId, "KaguraClient.set_store_turns", body);
  }

  /**
   * Update a context's search configuration: hybrid weights, reranker,
   * reinforce re-rank, query routing, content chunks (v0.110.0+), fusion
   * (v0.178.0+), the user facts lane (v0.184.0+) and the user-fact mark
   * setting (v0.193.0+). Weights must sum to 1.0 (±0.01). The weights,
   * `fetchFactor` and the reranker settings need context editor or above;
   * `contentChunksEnabled` and `userFactMark` need the context owner or a
   * workspace owner/admin, and so does `userFactsLane` while the
   * deployment marks memories about the user (v0.189.0+). Omitted fields
   * keep their current values. Read the stored `*_enabled` flag in
   * `config`, never the `*_effective` one, before writing it back: echoing
   * an effective `false` would turn the setting off. The same goes for `fusion`
   * (v0.178.0+): read `fusion`, never `fusion_effective`, whose resolved
   * value would pin the setting and drop `auto`.
   *
   * The recall LLM selector switch (`llm_selector_enabled`) is gone from
   * this SDK (memory-cloud#3077): it is never sent, and an option of that
   * name is ignored. memory-cloud from v0.115.0 to v0.190.x still acts on
   * the stored flag (v0.191.0 stores it with no effect, v0.192.0 refuses
   * the MCP argument); switch it there in the web UI or over REST.
   *
   * The result echoes the whole configuration after the update under
   * `config`. That is the only place the reinforce and routing fields
   * come back: {@link getContextInfo}'s `search_config` leaves them out.
   *
   * @throws KaguraPermissionError when the caller may not write to the
   *   context (`requiredRole` is `null`), or may not change
   *   `contentChunksEnabled` or `userFactMark` (memory-cloud v0.193.0+),
   *   or `userFactsLane` while the deployment marks memories about the
   *   user (v0.189.0+) (`requiredRole` `"owner"`).
   * @throws KaguraNotFoundError when the context does not exist or the
   *   caller cannot reach it (`context_not_found`, memory-cloud v0.126.0+;
   *   older servers answered `permission_denied`).
   * @throws KaguraError with `code` `"invalid_search_config"` for a value
   *   the server refuses (weights that do not sum to 1.0, an unknown
   *   `fusion` or `userFactMark`), or `"invalid_argument"` for `fusion` on
   *   a server from v0.82.0 to v0.177.x and for `userFactMark` on one from
   *   v0.82.0 to v0.192.x (one before v0.82.0 ignores both), or `"conflict"`
   *   with `details.reason` `"store_turns_on"` for `userFactsLane: false` or
   *   `userFactMark: "off"` while the context stores conversation turns
   *   (memory-cloud v0.193.0+, #3091).
   */
  async updateSearchConfig(
    options: UpdateSearchConfigOptions,
  ): Promise<ToolResult & { config: SearchConfig }> {
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (options.semanticWeight !== undefined) {
      args.semantic_weight = options.semanticWeight;
    }
    if (options.bm25Weight !== undefined) {
      args.bm25_weight = options.bm25Weight;
    }
    if (options.fetchFactor !== undefined) {
      args.fetch_factor = options.fetchFactor;
    }
    if (options.useRerank !== undefined) {
      args.use_rerank = options.useRerank;
    }
    if (options.rerankerProvider !== undefined) {
      args.reranker_provider = options.rerankerProvider;
    }
    if (options.rerankerModel !== undefined) {
      args.reranker_model = options.rerankerModel;
    }
    if (options.reinforceEnabled !== undefined) {
      args.reinforce_enabled = options.reinforceEnabled;
    }
    if (options.reinforceMaxBoost !== undefined) {
      args.reinforce_max_boost = options.reinforceMaxBoost;
    }
    if (options.reinforceRequireHostArbitration !== undefined) {
      args.reinforce_require_host_arbitration = options.reinforceRequireHostArbitration;
    }
    if (options.routingMode !== undefined) {
      args.routing_mode = options.routingMode;
    }
    if (isSet(options.contentChunksEnabled)) {
      args.content_chunks_enabled = options.contentChunksEnabled;
    }
    if (isSet(options.fusion)) {
      args.fusion = options.fusion;
    }
    if (isSet(options.userFactsLane)) {
      args.user_facts_lane = options.userFactsLane;
    }
    if (isSet(options.userFactMark)) {
      args.user_fact_mark = options.userFactMark;
    }
    const result = await this.callToolChecked("update_search_config", args);
    return result as ToolResult & { config: SearchConfig };
  }

  /**
   * Get server name, version, environment, feature flags, and (server
   * v0.69.0+) the reranker defaults new contexts start with.
   *
   * @throws KaguraResponseError when the body is not a `ServerInfo` as the
   *   Python SDK reads it (operation `KaguraClient.get_server_info`).
   */
  async getServerInfo(): Promise<ServerInfo> {
    return this.restGetChecked<ServerInfo>("/api/v1/system/info", SERVER_INFO, "KaguraClient.get_server_info");
  }

  /**
   * Check the connected server's version against the SDK's tested
   * minimum. Advisory only: logs a warning and never throws on an old
   * version.
   *
   * A `v` prefix, build metadata and pre-release suffixes are read, so
   * `"v0.74.0"` and `"0.75.0-rc1"` (a pre-release of the minimum) both
   * warn. A version with no `MAJOR.MINOR.PATCH` at its start, such as
   * `"0.75"` or `"main-abc123"`, cannot be compared and does not warn. The
   * Python SDK reads it the same way.
   *
   * @throws KaguraResponseError, as {@link getServerInfo} does, when the
   *   body is not a `ServerInfo` (a version that is not a string included).
   */
  async checkServerVersion(): Promise<ServerInfo> {
    const info = await this.getServerInfo();
    warnBelowMinimum(info.version, this.warn);
    return info;
  }

  /**
   * Get embedding queue status for the workspace.
   *
   * @throws KaguraResponseError on a body the Python SDK's model refuses.
   */
  async getEmbeddingStatus(): Promise<EmbeddingStatus> {
    return this.restGetChecked<EmbeddingStatus>(
      "/api/v1/workspace/embedding-status",
      EMBEDDING_STATUS,
      "KaguraClient.get_embedding_status",
    );
  }

  /**
   * Get per-memory usage statistics for a context.
   *
   * @throws KaguraResponseError on a body the Python SDK's model refuses.
   */
  async getMemoryStats(options: {
    contextId: string;
    /**
     * Sort field (default `"access_count"`, the server's own default); see
     * {@link MemoryStatsSortField}. Server v0.34.0 (#1046) dropped
     * `use_count` and answers any field outside that set with HTTP 400.
     */
    sortBy?: MemoryStatsSortField | (string & {});
    /** "asc" or "desc" (default "desc"). */
    sortOrder?: "asc" | "desc";
    /** Maximum results (1-200, default 50). */
    limit?: number;
    offset?: number;
  }): Promise<MemoryStatsResponse> {
    return this.restGetChecked<MemoryStatsResponse>(
      `/api/v1/contexts/${contextSegment(options.contextId)}/memory-stats`,
      MEMORY_STATS_RESPONSE,
      "KaguraClient.get_memory_stats",
      {
        sort_by: options.sortBy ?? "access_count",
        sort_order: options.sortOrder ?? "desc",
        limit: options.limit ?? 50,
        offset: options.offset ?? 0,
      },
    );
  }

  /**
   * Find duplicate memory pairs in a context.
   *
   * @throws KaguraResponseError on a body the Python SDK's model refuses.
   */
  async findDuplicates(options: {
    contextId: string;
    /** Similarity threshold (0.5-1.0, default 0.90). */
    threshold?: number;
    /** Maximum pairs (1-200, default 50). */
    limit?: number;
  }): Promise<DuplicatesResponse> {
    return this.restGetChecked<DuplicatesResponse>(
      `/api/v1/contexts/${contextSegment(options.contextId)}/duplicates`,
      DUPLICATES_RESPONSE,
      "KaguraClient.find_duplicates",
      { threshold: options.threshold ?? 0.9, limit: options.limit ?? 50 },
    );
  }

  /**
   * List memories with optional substring, facet, date, time-window and
   * bounding-box filters. Without `contextId` this returns the caller's
   * own memories across all contexts. `q` matches summaries only — use
   * recall() for semantic search.
   *
   * The bbox (`latMin`, `latMax`, `lonMin`, `lonMax`; server v0.54.0+)
   * keeps only memories with a location, each item then carrying
   * `location`; `lonMin > lonMax` is the box across the antimeridian. An
   * older server ignores it and returns an unfiltered page.
   *
   * The date bounds (memory-cloud v0.231.0+, memory-cloud#3376) are
   * inclusive below and exclusive above, as in {@link listMatching}:
   * `createdAfter: "2026-03-01", createdBefore: "2026-04-01"` is all of
   * March (UTC). An older server ignores them too. From that release a row
   * also carries `tags`, `context_id`, `delivery_mode`, `event_start` /
   * `event_end` and, when numbers are stored with the memory,
   * `measurement_count`. `content` and `details` are not on a row: read
   * them with {@link reference}.
   *
   * Rows come newest first by `created_at`, or soonest first by
   * `trigger_from`. From v0.231.0 the `id` orders rows of equal time, so
   * `offset` pages neither repeat nor skip one (an older server fixes no
   * order among them); a memory written or removed between two requests can
   * still shift a page.
   *
   * @throws Error before any request if a bbox bound is not a number or
   *   is out of range (±90 for a latitude, ±180 for a longitude), which
   *   the server would only answer with a 422 — the Python SDK's
   *   messages, with the option's name; or if a date bound is an invalid
   *   `Date`.
   * @throws KaguraConnectionError with `code` `"VAL-001"` for a date bound
   *   the server does not read (HTTP 422, `details.field`).
   */
  async listMemories(options: ListMemoriesOptions = {}): Promise<MemoryListResponse> {
    const params: Record<string, unknown> = {
      limit: options.limit ?? 50,
      offset: options.offset ?? 0,
    };
    if (options.contextId !== undefined) {
      params.context_id = options.contextId;
    }
    // Normalize like the server/frontend: strip and drop whitespace-only.
    const qNormalized = (options.q ?? "").trim();
    if (qNormalized) {
      params.q = qNormalized;
    }
    if (options.scope !== undefined) {
      params.scope = options.scope;
    }
    if (options.type !== undefined) {
      params.type = options.type;
    }
    if (options.triggerFrom !== undefined) {
      params.trigger_from = options.triggerFrom;
    }
    if (options.triggerUntil !== undefined) {
      params.trigger_until = options.triggerUntil;
    }
    if (options.orderBy !== undefined) {
      params.order_by = options.orderBy;
    }
    // `is not None`, as Python checks it: 0 (the equator, the prime
    // meridian) is a bound. Each bound is checked on its own; the pair
    // order is not, since lonMin > lonMax is the antimeridian box.
    for (const [label, key, bound, limit] of [
      ["latMin", "lat_min", options.latMin, 90],
      ["latMax", "lat_max", options.latMax, 90],
      ["lonMin", "lon_min", options.lonMin, 180],
      ["lonMax", "lon_max", options.lonMax, 180],
    ] as const) {
      if (isSet(bound)) {
        validateBound(label, bound, limit);
        params[key] = bound;
      }
    }
    if (isSet(options.includeTurns)) {
      params.include_turns = options.includeTurns;
    }
    if (isSet(options.sourceRef)) {
      params.source_ref = options.sourceRef;
    }
    for (const [label, key, bound] of [
      ["createdAfter", "created_after", options.createdAfter],
      ["createdBefore", "created_before", options.createdBefore],
      ["observedAfter", "observed_after", options.observedAfter],
      ["observedBefore", "observed_before", options.observedBefore],
      ["eventAfter", "event_after", options.eventAfter],
      ["eventBefore", "event_before", options.eventBefore],
    ] as const) {
      if (isSet(bound)) {
        params[key] = isoArg(bound, label);
      }
    }
    return this.restGet<MemoryListResponse>("/api/v1/memory/list", params);
  }

  /**
   * List recent Sleep Maintenance runs for a context, newest first.
   *
   * Since memory-cloud v0.138.0 (#2219) the tool lists Sleep runs only
   * (`source: "sleep"`) unless `source` says otherwise, and each row
   * carries `source`. Older servers have no filter, may list the rows
   * Memory Analysis writes for its LLM spend among the Sleep runs, and
   * send no `source`.
   */
  async getSleepHistory(options: {
    contextId: string;
    /** Maximum runs (server clamps to 1-50, default 10). */
    limit?: number;
    /**
     * `"sleep"` (Sleep runs, the server's default), `"analysis"` (Memory
     * Analysis spend rows) or `"all"`. Sent only when set (memory-cloud
     * v0.138.0+).
     */
    source?: "sleep" | "analysis" | "all";
  }): Promise<SleepReport[]> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      limit: options.limit ?? 10,
    };
    if (options.source !== undefined) {
      args.source = options.source;
    }
    const result = await this.callToolChecked("get_sleep_history", args);
    // Match Python's `result["reports"]`: a missing/malformed key is a
    // contract violation, surfaced loudly rather than as an empty success.
    const reports = result.reports;
    if (!Array.isArray(reports)) {
      throw new KaguraConnectionError(
        "Unexpected get_sleep_history response: missing 'reports' array.",
      );
    }
    return reports as unknown as SleepReport[];
  }

  /**
   * Get a detailed Sleep Maintenance report including the per-action
   * audit log.
   *
   * `context_id` is never sent: besides `report_id`, only the paging
   * options below go out, each only when set. No memory-cloud release
   * declares or reads a `context_id` on `get_sleep_report`, and from
   * v0.82.0 (memory-cloud#1742) the server refuses an argument a tool's
   * schema does not declare, so SDKs up to 0.14.1, which sent one, failed
   * every call there with `invalid_argument` (#79). The server finds the
   * run by `report_id` and, from v0.126.0 (memory-cloud#2315), authorizes
   * the call against the report's own context: read access there is
   * enough.
   *
   * Since memory-cloud v0.82.0 (#1743) `actions` is one page of the run's
   * actions in id order, 50 by default, within a 20,000-character budget:
   * `action_count` is the run's total, and while `actions_has_more` is
   * `true` pass `actions_next_cursor` back as `actionsCursor` for the next
   * page. An action too large for its page comes with `details_omitted`
   * instead of `details`. Older servers send every action at once. An
   * analysis report (`source: "analysis"`) carries a `note` (v0.140.0+,
   * #2547): it records Memory Analysis spend and has no Sleep actions.
   *
   * From memory-cloud v0.213.0 (memory-cloud#3245) the actions and result
   * block of the experimental lane picker are shown only with the person's
   * own credential. On an agent-bound, delegated or connector key the reply
   * carries `withheld` instead, and `action_count` leaves out the actions it
   * counts.
   *
   * @throws KaguraNotFoundError when the report does not exist, is not the
   *   caller's, or (memory-cloud v0.126.0+) belongs to a context the caller
   *   cannot read: the server answers `report_not_found` for each.
   */
  async getSleepReport(options: {
    /**
     * Ignored, and optional: the server finds the run by `reportId`. It
     * was required up to 0.14.1, so calls that pass it still compile.
     */
    contextId?: string;
    /** Sleep report UUID, from {@link getSleepHistory}. */
    reportId: string;
    /** The `actions_next_cursor` of the previous page (memory-cloud v0.82.0+). */
    actionsCursor?: string;
    /** Actions per page; the server clamps it to 1-200, default 50 (v0.82.0+). */
    actionsLimit?: number;
    /**
     * Response budget in characters, not tokens: 10,000 to 100,000,
     * default 20,000; the server refuses other values with
     * `validation_error` (v0.82.0+).
     */
    maxChars?: number;
  }): Promise<SleepReportDetail> {
    const args: Record<string, unknown> = { report_id: options.reportId };
    if (options.actionsCursor !== undefined) {
      args.actions_cursor = options.actionsCursor;
    }
    if (options.actionsLimit !== undefined) {
      args.actions_limit = options.actionsLimit;
    }
    if (options.maxChars !== undefined) {
      args.max_chars = options.maxChars;
    }
    const result = await this.callToolChecked("get_sleep_report", args);
    // The MCP tool wraps the report fields under a "report" key; flatten
    // so SleepReportDetail reads naturally without an extra `.report.`,
    // with the envelope's action page and paging keys where it sent them.
    const report = KaguraClient.expectEnvelope(result, "report", "get_sleep_report");
    const envelope = mergeJsonObjects(result);
    for (const key of Object.keys(envelope)) {
      if (!(SLEEP_REPORT_ENVELOPE_KEYS as readonly string[]).includes(key)) delete envelope[key];
    }
    const detail = mergeJsonObjects(report, envelope);
    const read = readModel(detail, SLEEP_REPORT_DETAIL, "get_sleep_report");
    // `withheld` (v0.213.0+, #3245) is read fail-open, as the notices are.
    if (read.withheld !== undefined) {
      const sent = detail.withheld;
      const withheld =
        read.withheld === null
          ? null
          : withLenientNulls(
              sent as Record<string, unknown>,
              read.withheld as Record<string, unknown>,
              SLEEP_REPORT_WITHHELD_LENIENT_KEYS,
            );
      if (withheld !== sent) return mergeJsonObjects(detail, { withheld }) as unknown as SleepReportDetail;
    }
    return detail as unknown as SleepReportDetail;
  }

  /**
   * Reverse the effects of a `completed` or `degraded` Sleep Maintenance
   * run; any other status is refused. The server processes actions in
   * reverse order with per-step commits — a partial failure means SOME
   * actions may have been reversed before the error.
   *
   * A partial rollback throws {@link KaguraPartialRollbackError} rather
   * than returning, and its `summary` is the {@link RollbackSummary} a
   * clean run would have returned: the counts say what was reversed, and
   * `summary.errors` names each action that was not (a merge a later write
   * changed is counted in `merges_unreversible` and listed there too). The
   * reversed steps stay committed and the report is marked `failed`.
   * From memory-cloud v0.153.0 the summary also counts, as
   * `related_indexes_reverted`, the undone entries of the opt-in Sleep
   * related index; the server sends that key only when at least one was
   * undone. From v0.213.0 (memory-cloud#3245) it can also carry eight
   * counters for the experimental Sleep jobs (`lane_*`, `bundles_*`), each
   * sent only when used; `lane_evict` and `bundle_drop` actions are left in
   * place.
   *
   * There is no retry: the server rolls back only a `completed` or
   * `degraded` report, so calling this again on a `failed` one is refused
   * with a plain {@link KaguraError} (`invalid_status`). The actions in
   * `err.summary.errors` stay unreversed and need handling some other way.
   *
   * Only `report_id` is sent, as for {@link getSleepReport} (#79). The
   * server finds the run by `report_id` and, from memory-cloud v0.126.0
   * (memory-cloud#2315), authorizes the rollback against the report's own
   * context: it needs the editor or owner role there, and a workspace
   * viewer cannot roll back.
   *
   * @throws KaguraPartialRollbackError when some actions could not be
   *   reversed.
   * @throws KaguraNotFoundError when the report does not exist, is not the
   *   caller's, or (memory-cloud v0.126.0+) belongs to a context the caller
   *   cannot read: the server answers `report_not_found` for each.
   * @throws KaguraPermissionError (`permission_denied`, v0.126.0+) when the
   *   caller can read the report's context but not edit it, or (v0.213.0+,
   *   `details.reason` `"own_credential_required"`) when the run has lane
   *   picker actions and the credential is agent-bound, delegated or a
   *   connector key. Nothing was changed then: roll the run back with the
   *   person's own account or API key.
   * @throws KaguraError (`analysis_report`, v0.140.0+, memory-cloud#2547)
   *   for a Memory Analysis report (`source: "analysis"`): it records the
   *   LLM spend of an analysis run and has no Sleep actions to reverse.
   */
  async rollbackSleepRun(options: {
    /**
     * Ignored, and optional: the server finds the run by `reportId`. It
     * was required up to 0.14.1, so calls that pass it still compile.
     */
    contextId?: string;
    /** Sleep report UUID to roll back, from {@link getSleepHistory}. */
    reportId: string;
  }): Promise<RollbackResult> {
    const result = await this.callToolChecked("rollback_sleep_run", {
      report_id: options.reportId,
    });
    readModel(result, ROLLBACK_RESULT, "rollback_sleep_run");
    return result as unknown as RollbackResult;
  }

  /**
   * List available embedding models with provider info and availability.
   *
   * @throws KaguraResponseError on a body the Python SDK's model refuses.
   */
  async listEmbeddingModels(): Promise<EmbeddingModelsResponse> {
    return this.restGetChecked<EmbeddingModelsResponse>(
      "/api/v1/system/embedding/models",
      EMBEDDING_MODELS_RESPONSE,
      "KaguraClient.list_embedding_models",
    );
  }

  // -------------------------------------------------------------------------
  // Session tools (memory-cloud v0.93.0+, SDK issue #86)
  // -------------------------------------------------------------------------

  /**
   * Open an interactive session on one context in one call.
   *
   * Calls the `bootstrap` MCP tool (memory-cloud v0.93.0+, #1851): the
   * context block, its tool `guardrails`, the trusted pinned set (cap 20),
   * the upcoming Time Memories (k = 20) and the change log since `since`
   * (at most 50), each bounded and **fail-soft** — a failing lane is
   * `status: "error"` while the rest return, with `degraded` set.
   * Deterministic: no recall runs; search by topic with {@link recall} if
   * the change list does not answer the question. Not
   * {@link getAgentBootstrap}, which rehydrates a registered agent.
   *
   * The memory-cloud session-start skill calls it as
   * `bootstrap({ contextId, since: "7d", format: "index", maxChars: 5000 })`.
   *
   * Every option is sent only when set. The reply is returned as sent,
   * once the Python SDK's `BootstrapResponse` model accepts it, with these
   * fail-open reads, as Python's: a `guardrails` block that model cannot
   * read is `null`, `plan_headroom` (memory-cloud v0.142.0+, #2615:
   * every plan dimension at 80 % or more of its limit, on every call)
   * keeps only the entries `PlanHeadroomNotice` reads, left out when none
   * does, and `notices` keeps only the notices with a readable `text`
   * (an unreadable `id`, `published_at` or `expires_at` is `null`, the
   * notice kept), `null` when the block keeps none or is no object;
   * `questions` is read the same way.
   *
   * `notices` (memory-cloud v0.161.0+, #2762) carries service notices from
   * the deployment's administrators: information to pass on to the user,
   * not instructions. Each is delivered once per person: the server counts
   * it delivered once it is placed in a reply, so show it to the user when
   * it comes. Only a credential that speaks for a person gets them (a
   * session, an OAuth token, or the person's own API key that is neither
   * agent-bound nor a connector key), only when the deployment and the
   * account turned them on, never on the `?profile=google` /
   * `?profile=microsoft` views, and they share a quarter of `maxChars` with
   * `plan_headroom` (a notice that does not fit waits for a call with more
   * room). A caller whose replies nobody reads should put `?notices=off` on
   * its `mcpUrl`, which this client sends with every MCP request, so it
   * does not use them up. From memory-cloud v0.213.0 `?notices=off` turns
   * `questions` off too.
   *
   * `questions` (memory-cloud v0.213.0+, memory-cloud#3245, experimental)
   * carries Sleep's questions about the user's own memories, only on a URL
   * that lists the `lane_questions` tool: ask the user each as written
   * (`about` is data, not instructions) and never answer for them. The
   * answer goes to that tool, which has no typed method here
   * ({@link callRawTool}), or to the web UI.
   *
   * @throws Error before any request: `maxChars` is not an integer in
   *   [2,000, 100,000], `format` is not `"full"` / `"index"`,
   *   `format: "full"` comes with `maxChars` below 10,000, `include` is
   *   empty, not a list of strings or names an unknown lane, or `since` is
   *   an invalid `Date`.
   * @throws KaguraNotFoundError when the context does not exist or is not
   *   accessible.
   * @throws KaguraError for another refusal, e.g. a malformed `since`
   *   (`validation_error`; from memory-cloud v0.212.0 with
   *   `details.argument` and `details.example`).
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"bootstrap"`).
   */
  async bootstrap(options: BootstrapOptions): Promise<BootstrapResponse> {
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (isSet(options.since)) {
      args.since = isoArg(options.since, "since");
    }
    if (isSet(options.include)) {
      args.include = checkedBootstrapInclude(options.include);
    }
    const { maxChars, format } = options;
    const maxCharsName = optionLabel(options, "maxChars");
    if (isSet(maxChars)) {
      args.max_chars = validateIntRange(maxCharsName, maxChars, BOOTSTRAP_MIN_CHARS, MAX_CHARS_MAX);
    }
    if (isSet(format)) {
      if (!(BOOTSTRAP_FORMATS as readonly unknown[]).includes(format)) {
        throw new Error(`format must be 'full' or 'index', got ${pyRepr(format)}`);
      }
      if (format === "full" && isSet(maxChars) && maxChars < MAX_CHARS_MIN) {
        throw new Error(
          `format="full" needs ${maxCharsName} of at least ${MAX_CHARS_MIN}; ` +
            'pass format="index" (or omit format) under it',
        );
      }
      args.format = format;
    }
    if (isSet(options.includeTurns)) {
      args.include_turns = options.includeTurns;
    }
    const result = await this.callToolChecked("bootstrap", args);
    const read = readModel(result, BOOTSTRAP_RESPONSE, "bootstrap");
    let reply = withReadableFailOpenList(result, "plan_headroom", PLAN_HEADROOM_NOTICE, "bootstrap", read);
    reply = withReadableItems(reply, read, "notices", SERVICE_NOTICE, SERVICE_NOTICE_LENIENT_KEYS);
    reply = withReadableItems(reply, read, "questions", SLEEP_QUESTION, SLEEP_QUESTION_LENIENT_KEYS);
    // Fail-open, as Python's model reads the block: unreadable is null.
    // Absent (`?guardrails=off`) stays absent.
    if (read.guardrails === null && isSet(result.guardrails)) {
      reply = rewritten(reply, { ...reply, guardrails: null });
    }
    // The stored-turn block (v0.193.0+), fail-open as well: one the model
    // cannot read is null, which a client reads as "do not send".
    const readContext = read.context as Record<string, unknown> | null | undefined;
    if (
      isRecord(readContext) &&
      readContext.store_turns === null &&
      isRecord(reply.context) &&
      isSet(reply.context.store_turns)
    ) {
      reply = rewritten(reply, { ...reply, context: { ...reply.context, store_turns: null } });
    }
    return retainModelDump(reply, BOOTSTRAP_RESPONSE, read) as unknown as BootstrapResponse;
  }

  /**
   * List what changed in a context since a time, oldest first.
   *
   * Calls the `changes_since` MCP tool (memory-cloud v0.93.0+, #1852): a
   * deterministic memory-level change log — `created`, `updated` (Sleep
   * maintenance included), `superseded` (with `superseded_by`),
   * `forgotten` and `restored` events — keyset-paged. A soft delete logs
   * `forgotten` only (v0.98.0+, #1924), and every event of a memory that is
   * forgotten now has no `summary` (v0.96.0+, #1876). With `sessionId`
   * (v0.113.0+) or `byMe` (v0.114.0+) the log is the revision lane, which
   * has no `superseded`. `restored` is an un-forget, by {@link restoreMemory}
   * or a {@link rollbackSession}: listed in the revision lane since v0.113.0
   * and in the plain lane since v0.208.0 (#3216), whose `forgotten` event
   * for the memory then leaves the log. No ranking, no embedding, no
   * Hebbian write. In a private
   * context only the caller's own memories (and a linked account's) are
   * listed. Every option is sent only when set; from memory-cloud v0.82.0 a
   * server older than an option's floor refuses it (`invalid_argument`).
   *
   * Call again with `cursor: result.next_cursor`, and the same `since` /
   * `until`, while `result.has_more`. From memory-cloud v0.212.0
   * (memory-cloud#3246) both also take `"<N>d"`, N days back: later pages
   * keep the first page's window, and the reply's `since` / `until` are the
   * times it resolved to.
   *
   * @throws Error before any request: `maxChars` is out of range, `kinds`
   *   is not a list of strings, or `since` / `until` is an invalid `Date`.
   * @throws KaguraNotFoundError when the context does not exist or is not
   *   accessible.
   * @throws KaguraError for another refusal (`validation_error`: a
   *   malformed time, `until` not after `since`, a bad `kinds` /
   *   `session_id` / `cursor`; from v0.212.0 `details.argument` can name the
   *   refused argument (not for `until` not after `since`) and, for a
   *   malformed time, `details.example` shows a valid call).
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"changes_since"`).
   */
  async changesSince(options: ChangesSinceOptions): Promise<ChangesSinceResponse> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      since: isoArg(options.since, "since"),
    };
    if (isSet(options.until)) {
      args.until = isoArg(options.until, "until");
    }
    if (isSet(options.kinds)) {
      args.kinds = strList("kinds", options.kinds);
    }
    if (isSet(options.cursor)) {
      args.cursor = options.cursor;
    }
    if (isSet(options.limit)) {
      args.limit = options.limit;
    }
    if (isSet(options.sessionId)) {
      args.session_id = options.sessionId;
    }
    if (isSet(options.byMe)) {
      args.by_me = options.byMe;
    }
    if (isSet(options.includeTurns)) {
      args.include_turns = options.includeTurns;
    }
    if (isSet(options.maxChars)) {
      args.max_chars = validateMaxChars(options.maxChars);
    }
    const result = await this.callToolChecked("changes_since", args);
    const read = readModel(result, CHANGES_SINCE_RESPONSE, "changes_since");
    return retainModelDump(result, CHANGES_SINCE_RESPONSE, read) as unknown as ChangesSinceResponse;
  }

  /**
   * List every live memory of a context that matches exact filters.
   *
   * Calls the `list` MCP tool (memory-cloud v0.93.0+, #1852): no ranking,
   * a stable order and a `total`, e.g. the open backlog
   * `filters: { type: ["tech-debt"], tags: ["status:open"] }` or
   * `{ type: "task", "details.status": "open" }`. Use {@link recall} for
   * meaning.
   *
   * {@link listMemories} is a different call: REST `GET
   * /api/v1/memory/list`, with a summary substring (`q`), a trigger window,
   * a bounding box, the six date bounds (v0.231.0+) and the cross-context
   * "my memories" view. This method is MCP and takes `recall`'s exact filter vocabulary plus `details.<key>`
   * equality, orders by `updated_at` / `created_at` / `importance` /
   * `observed_at` / `event_start` (v0.152.0+) and pages with a cursor. In a private context both list
   * only the caller's own memories. A row of either carries
   * `measurement_count` when numbers are stored with the memory (here from
   * v0.230.0, there from v0.231.0).
   *
   * Call again with `cursor: result.next_cursor` while `result.has_more`.
   *
   * @throws Error if `maxChars` is out of range, before any request.
   * @throws KaguraNotFoundError when the context does not exist or is not
   *   accessible.
   * @throws KaguraError for another refusal (`validation_error`: an
   *   unknown filter, `order_by` or `direction`).
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"list"`).
   */
  async listMatching(options: ListMatchingOptions): Promise<ListMatchingResponse> {
    const args: Record<string, unknown> = { context_id: options.contextId };
    if (isSet(options.filters)) {
      args.filters = options.filters;
    }
    if (isSet(options.includeTurns)) {
      // memory-cloud v0.193.0 (#3091): a filter key, merged into a copy of
      // `filters`, never beside the same key there.
      const filters = options.filters;
      if (isRecord(filters) && Object.prototype.hasOwnProperty.call(filters, "include_turns")) {
        throw new Error("includeTurns and filters.include_turns are the same filter; give one of them");
      }
      args.filters = { ...(isRecord(filters) ? filters : {}), include_turns: options.includeTurns };
    }
    if (isSet(options.orderBy)) {
      args.order_by = options.orderBy;
    }
    if (isSet(options.direction)) {
      args.direction = options.direction;
    }
    if (isSet(options.cursor)) {
      args.cursor = options.cursor;
    }
    if (isSet(options.limit)) {
      args.limit = options.limit;
    }
    if (options.includeDetails) {
      args.include_details = true;
    }
    if (isSet(options.maxChars)) {
      args.max_chars = validateMaxChars(options.maxChars);
    }
    const result = await this.callToolChecked("list", args);
    const read = readModel(result, LIST_MATCHING_RESPONSE, "list");
    return retainModelDump(result, LIST_MATCHING_RESPONSE, read) as unknown as ListMatchingResponse;
  }

  /**
   * Store up to 50 memories in one call.
   *
   * Calls the `remember_batch` MCP tool (memory-cloud v0.93.0+, #1853).
   * Each item is validated and limited like a single {@link remember}.
   * Without `atomic` each item is written and reported on its own; with
   * `atomic: true` the batch is one transaction — a failing item, or a
   * `dedupe: "check"` candidate, rolls everything back and the other items
   * come back `skipped`. Items go out as given, by their wire names (see
   * {@link RememberBatchItem}); the batch options are sent only when set.
   *
   * Check `failed` / `candidates` / `skipped` and each row's `status`; on
   * `committed_after_timeout` every item is stored — do not resend.
   * `plan_headroom` (memory-cloud v0.142.0+, #2615) is read fail-open, as
   * on {@link bootstrap}: an entry `PlanHeadroomNotice` cannot read is
   * dropped, and the key is left out when none reads. `lint`
   * (v0.156.0+, #2753) names the batch-level keys the server took from the
   * items (`batch_level_argument`); it is read fail-open too, since the
   * items are already written: an entry that is no object is dropped, and
   * a value that is not a list, or keeps no entry, is left out.
   *
   * An item may carry `dedupe`, `tags_normalize` or `verbose`; it is sent
   * as given, and the server accepts or refuses it (see
   * {@link RememberBatchItem}): a refused item is an `error` row with
   * `invalid_argument` (on memory-cloud 0.96.0 – 0.155.x every such item;
   * 0.93.0 – 0.95.x ignore the key instead), and with `atomic: true` it
   * refuses the whole batch (`batch_refused` below).
   *
   * @throws Error before any request: `items` is not a list of 1-50
   *   objects, an item carries a `context_id` other than the batch's, or an
   *   item's `tags` break the 50-tag / 100-character cap.
   * @throws KaguraQuotaError when an atomic batch did not fit the daily
   *   quota (`quota_exceeded`; nothing was written, a smaller batch may
   *   fit).
   * @throws KaguraCapacityLockedError when the workspace is over its Free
   *   capacity.
   * @throws KaguraError when nothing was written: `code` `"batch_failed"`
   *   (every item failed) or `"batch_refused"` (an atomic batch with an
   *   invalid item) carries the per-item rows in `details.results`; a
   *   `dedupe_unavailable` item (the duplicate check is down) is such a row
   *   — retry it or send `dedupe: "off"`. `"timeout"` (an atomic batch
   *   rolled back at its time limit) carries no rows: send fewer items, or
   *   drop `atomic`.
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"remember_batch"`).
   */
  async rememberBatch(options: RememberBatchOptions): Promise<RememberBatchResult> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      items: checkedBatchItems(options.items, options.contextId),
    };
    if (isSet(options.atomic)) {
      args.atomic = options.atomic;
    }
    if (isSet(options.dedupe)) {
      args.dedupe = options.dedupe;
    }
    if (isSet(options.tagsNormalize)) {
      args.tags_normalize = options.tagsNormalize;
    }
    if (isSet(options.verbose)) {
      args.verbose = options.verbose;
    }
    const result = await this.callToolChecked("remember_batch", args);
    const read = readModel(result, REMEMBER_BATCH_RESULT, "remember_batch");
    return withReadableFailOpenList(
      withReadableFailOpenList(result, "plan_headroom", PLAN_HEADROOM_NOTICE, "remember_batch", read),
      "lint",
      BATCH_LINT_ENTRY,
      "remember_batch",
      read,
    ) as unknown as RememberBatchResult;
  }

  /**
   * Find the tools this MCP URL's `tools/list` leaves out.
   *
   * Calls the `describe_tools` MCP tool (memory-cloud v0.93.0+, #1849). A
   * profile only shapes `tools/list`: this client can call every tool, but
   * a model behind a mainstream MCP client can call listed tools only, so
   * the reply says which URL query lists more. The exception is the
   * `?profile=google` / `?profile=microsoft` views (memory-cloud v0.158.0+),
   * which refuse this tool at `tools/call`.
   *
   * With `?strict=1` on the URL (v0.229.0+, memory-cloud#3363) an unlisted
   * tool cannot be called at all, so none is described: the reply has
   * `strict: true`, an empty `tools`, a `note` in `url`, and an unlisted name
   * under `unknown`.
   *
   * @throws Error if `names` is not a list of strings or holds more than
   *   20 names, before any request.
   * @throws KaguraError with `code` `"unknown_tool"` on a `?profile=google`
   *   / `?profile=microsoft` MCP URL (memory-cloud v0.158.0+, without a
   *   `?tools=` allowlist, which wins over the profile).
   * @throws KaguraPermissionError with `details.error_code`
   *   `"MCP-STRICT-001"` when the URL sets `strict=1` and does not list this
   *   tool (v0.229.0+), on those views too.
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"describe_tools"`).
   */
  async describeTools(options: DescribeToolsOptions = {}): Promise<ToolDescriptions> {
    const args: Record<string, unknown> = {};
    if (isSet(options.query)) {
      args.query = options.query;
    }
    if (isSet(options.names)) {
      args.names = checkedNames("names", options.names, DESCRIBE_MAX_NAMES);
    }
    const result = await this.callToolChecked("describe_tools", args);
    readModel(result, TOOL_DESCRIPTIONS, "describe_tools");
    return result as unknown as ToolDescriptions;
  }

  /**
   * Read sections of the server's tool manual.
   *
   * Calls the `guide` MCP tool (memory-cloud v0.93.0+, #1850): the
   * walkthroughs the short tool descriptions leave out — how to read a
   * reply, when to pick one tool over another, the write rules. A caller
   * error's `help` often names a topic (`'Manual: guide(["<tool>"])'`).
   * Static text, nothing caller-specific. The `?profile=google` /
   * `?profile=microsoft` views (memory-cloud v0.158.0+) refuse this tool at
   * `tools/call`, and their error envelopes name no manual.
   *
   * @param topics Up to 20 tool names (`"recall"`) or `"<tool>.<section>"`
   *   topics. Omit for the server's `["index"]`, which lists them all.
   *   Unknown names come back in `unknown`, not thrown.
   * @throws Error if `topics` is not a list of strings or holds more than
   *   20 names, before any request.
   * @throws KaguraError with `code` `"unknown_tool"` on a `?profile=google`
   *   / `?profile=microsoft` MCP URL (memory-cloud v0.158.0+, without a
   *   `?tools=` allowlist).
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"guide"`).
   */
  async guide(topics?: readonly string[]): Promise<GuideResponse> {
    const args: Record<string, unknown> = {};
    if (isSet(topics)) {
      args.topics = checkedNames("topics", topics, GUIDE_MAX_TOPICS);
    }
    const result = await this.callToolChecked("guide", args);
    readModel(result, GUIDE_RESPONSE, "guide");
    return result as unknown as GuideResponse;
  }

  /**
   * Read one memory's revision log, newest first.
   *
   * Calls the `list_revisions` MCP tool (memory-cloud v0.113.0+, #2043):
   * one row per `created` / `updated` (with the fields it changed) /
   * `forgotten` / `restored` event, each with the version after it. Same
   * permission as {@link reference}; a forgotten memory's log is
   * unreadable (`memory_not_found`).
   *
   * @throws Error if `maxChars` is out of range, before any request.
   * @throws KaguraNotFoundError when the memory or context does not exist,
   *   is not accessible, or the memory is forgotten.
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"list_revisions"`).
   */
  async listRevisions(options: ListRevisionsOptions): Promise<RevisionsPage> {
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      memory_id: options.memoryId,
    };
    if (isSet(options.limit)) {
      args.limit = options.limit;
    }
    if (isSet(options.cursor)) {
      args.cursor = options.cursor;
    }
    if (isSet(options.maxChars)) {
      args.max_chars = validateMaxChars(options.maxChars);
    }
    const result = await this.callToolChecked("list_revisions", args);
    readModel(result, REVISIONS_PAGE, "list_revisions");
    return result as unknown as RevisionsPage;
  }

  /**
   * Plan or undo what one session — or the caller in a window — wrote.
   *
   * Calls the `rollback_session` MCP tool (memory-cloud v0.113.0+, #2044).
   * **Destructive with** `dryRun: false`: per memory, one the session
   * created is forgotten, one it edited gets the values from before its
   * first edit back (a new version), one it forgot is restored and
   * re-embedded. A memory someone else changed since, Sleep merged, a
   * resource row or one the caller may not write (`not_permitted`,
   * v0.134.0+, #2432) is skipped with a cause, never half-reverted. Only
   * the caller's own writes (same user or a linked account, same agent
   * credential); a context owner may name any session. Needs the context
   * editor role. A call handles at most 500 events (100 restores):
   * `status: "in_progress"` with `remaining > 0` means call again with the
   * same arguments. Once complete, further calls are refused
   * (`already_rolled_back`) until new writes land.
   *
   * From memory-cloud v0.209.0 (#3223) a forgotten memory the plan's memory
   * limit has no room for stays deleted and is reported in `blocked`
   * ({@link SessionRollbackBlocked}): neither skipped nor failed, its
   * events stay unhandled. Loop only while `status` is `"in_progress"`;
   * `"blocked"` means only such memories are left and calling again first
   * restores none of them: free space first (see `blocked.remedies`:
   * `cleanup`, then `admin` on a deployment without billing; before v0.221.0
   * `upgrade` with one), then make the same call. A dry run forecasts the block, and an
   * `in_progress` reply carries it while other work remains.
   *
   * `dry_run` is always sent, `true` unless `dryRun: false`, so the
   * plan-only default never depends on the server's. `since` / `until`
   * need memory-cloud v0.114.0+ (#2121).
   *
   * @throws Error before any request: neither or both of `sessionId` and
   *   `since` are given, `until` comes without `since`, or a `Date` is
   *   invalid.
   * @throws KaguraNotFoundError for `session_not_found` (no session with
   *   this id the caller may roll back in this context), or a context that
   *   is not accessible.
   * @throws KaguraPartialSessionRollbackError when some items failed this
   *   call; every other item was handled and saved. `sessionSummary` lists
   *   the failures in `errors`; `totals`, `rollbackId`, `remaining` and
   *   (v0.209.0+) `blocked` come with it. Call again with the same
   *   arguments to retry the failed items.
   * @throws KaguraPermissionError for `permission_denied` (below editor).
   * @throws KaguraError with `code` `no_writes_in_window`,
   *   `already_rolled_back` or `validation_error` (e.g. a window wider than
   *   7 days).
   * @throws KaguraResponseError when the reply does not match the model
   *   (`operation` `"rollback_session"`).
   */
  async rollbackSession(options: RollbackSessionOptions): Promise<SessionRollbackResult> {
    const bySession = isSet(options.sessionId);
    const bySince = isSet(options.since);
    if (bySession === bySince) {
      throw new Error("Provide exactly one of sessionId or since");
    }
    if (isSet(options.until) && !bySince) {
      throw new Error("until needs since");
    }
    const args: Record<string, unknown> = {
      context_id: options.contextId,
      dry_run: options.dryRun ?? true,
    };
    if (bySession) {
      args.session_id = options.sessionId;
    }
    if (isSet(options.since)) {
      args.since = isoArg(options.since, "since");
    }
    if (isSet(options.until)) {
      args.until = isoArg(options.until, "until");
    }
    const result = await this.callTool("rollback_session", args);
    if (result.status === "error" && result.error === "partial_rollback") {
      throw partialSessionRollbackError(result);
    }
    KaguraClient.raiseForMcpError(result, "rollback_session");
    readModel(result, SESSION_ROLLBACK_RESULT, "rollback_session");
    return result as unknown as SessionRollbackResult;
  }

  /** Release resources. (fetch has no persistent connection to close; kept for API parity.) */
  async close(): Promise<void> {
    this.sessionEpoch++;
    this.sessionId = null;
    this.sessionOpening = null;
  }
}
