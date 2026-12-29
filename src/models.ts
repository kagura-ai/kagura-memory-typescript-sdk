/**
 * Wire-format models for the Kagura Memory SDK (port of models.py).
 *
 * These interfaces describe the JSON wire shapes exchanged with the Kagura
 * Memory server, so field names stay snake_case exactly as pydantic
 * serializes them. All `datetime` fields from the Python SDK arrive as
 * ISO 8601 strings on the wire and are typed `string` here.
 *
 * Fields that carry a default in the Python models (including `None`
 * defaults) are optional here — servers may omit them.
 */

// ---------------------------------------------------------------------------
// Embedding model metadata
// ---------------------------------------------------------------------------

/** An embedding model available on the server. */
export interface EmbeddingModel {
  name: string;
  dimensions: number;
  provider: string;
  available: boolean;
}

/** Response from the embedding models endpoint. */
export interface EmbeddingModelsResponse {
  models: EmbeddingModel[];
  default_model: string;
}

// ---------------------------------------------------------------------------
// Server info & usage models (v0.6.1)
// ---------------------------------------------------------------------------

/**
 * Deployment feature flags reported by the server.
 *
 * Each says whether the deployment offers a feature at all, not whether the
 * caller's plan includes it. A v0.141.0 server sends all twelve named here;
 * an older one omits the flags it predates, which then read as `false`. The
 * index signature keeps a flag a later server adds type-checking.
 */
export interface ServerFeatures {
  /** @default false */
  neural_memory?: boolean;
  /** @default false */
  research_tools?: boolean;
  /** The web UI's Plan page (server v0.40.0+). */
  plan_page?: boolean;
  /** Bring-your-own provider keys and the workspace cost dashboard (server v0.42.0+). */
  byok?: boolean;
  /** Whether the web UI shows costs at all (server v0.69.0+). */
  cost_display?: boolean;
  /** Connectors run on a shared managed worker (server v0.59.1+). */
  managed_connectors?: boolean;
  /** Memory Analysis can run without a workspace LLM key (server v0.69.0+). */
  managed_llm?: boolean;
  /** Referral endpoints are enabled (server v0.63.0+). */
  referrals?: boolean;
  /**
   * New accounts are admitted by beta invite (server v0.70.0+);
   * `auth login --invite` reads it.
   */
  beta_invites?: boolean;
  /**
   * Reranking is switched on and its default provider can run (server
   * v0.69.0+). A plan can still exclude it.
   */
  reranking?: boolean;
  /**
   * Content chunk vectors are a plan feature with a per-plan context cap
   * (`CONTENT_CHUNKS_REQUIRE_PLAN`; memory-cloud v0.113.0+, #2103; off by
   * default). @default false
   */
  content_chunks_require_plan?: boolean;
  /**
   * The recall LLM selector is a plan feature with a per-plan context cap
   * (`LLM_SELECTOR_REQUIRE_PLAN`; memory-cloud v0.115.0+, #2144; off by
   * default). @default false
   *
   * @deprecated No effect from memory-cloud 0.191.0 (memory-cloud#3077):
   * recall no longer runs the selector, the plan gate is gone and the flag
   * is always `false`; memory-cloud v0.192.0 no longer sends it.
   */
  llm_selector_require_plan?: boolean;
  /**
   * The deployment gates the user-fact mark by plan
   * (`USER_FACT_MARK_REQUIRE_PLAN`; memory-cloud v0.190.0+, #3076; off by
   * default): where the mark runs, only workspaces whose plan has it are
   * judged, and nothing is refused. `true` does not say that the mark runs
   * at all (with the mark off every context reports `"off"`); a context's
   * {@link SearchConfig.user_fact_mark_state} says whether it runs there.
   * @default false
   */
  user_fact_mark_require_plan?: boolean;
  /**
   * The user-fact mark runs on this deployment (`USER_FACT_MARK_MODE=llm`
   * on the Qdrant store; memory-cloud v0.200.0+, memory-cloud#3147). A
   * context's {@link SearchConfig.user_fact_mark_state} still says whether
   * it runs there. Absent on an older server. @default false
   */
  user_fact_mark?: boolean;
  /**
   * This deployment can store conversation turns at all: the
   * `STORE_TURNS_ENABLED` switch, the turn retention job and the
   * user-fact mark all on (memory-cloud v0.200.0+, memory-cloud#3147). A
   * plan that lacks the mark where it is plan-gated still stores none.
   * Absent on an older server. @default false
   */
  store_turns?: boolean;
  /**
   * The vector store keeps content chunk vectors (Qdrant; the embedded
   * LanceDB store does not; memory-cloud v0.200.0+, memory-cloud#3147).
   * {@link content_chunks_require_plan} says whether a plan gates them.
   * Absent on an older server. @default false
   */
  content_chunks?: boolean;
  /**
   * The deployment runs the experimental Sleep jobs
   * (`SLEEP_EXPERIMENTAL_JOBS_ENABLED`, off by default; memory-cloud
   * v0.212.0+, memory-cloud#3245). A context's
   * {@link SearchConfig.sleep_jobs} says whether each runs there. Absent on
   * an older server. @default false
   */
  sleep_experimental_jobs?: boolean;
  [key: string]: boolean | undefined;
}

/**
 * The reranker settings a new context starts with — the deployment default
 * (server v0.69.0+). Provider and model names only; never a URL or a key.
 */
export interface SearchDefaults {
  use_rerank: boolean;
  /** Known values: `voyage`, `cohere`, `self_hosted`. */
  reranker_provider: string;
  reranker_model: string;
}

/** Server information from `/api/v1/system/info`. */
export interface ServerInfo {
  name: string;
  version: string;
  description?: string | null;
  environment?: string | null;
  /** Server v0.69.0+. */
  search_defaults?: SearchDefaults;
  /**
   * The terms-of-service version (server v0.77.0+); `null` when the
   * deployment does not record acceptance. Accepting the terms is a web
   * sign-in step and never gates API or MCP calls.
   */
  terms_version?: string | null;
  features?: ServerFeatures;
}

/** Usage vs limit for a single resource category. */
export interface UsageQuota {
  used: number;
  limit: number;
  percentage?: number | null;
}

/**
 * Quota with limit only (no usage counter).
 *
 * @deprecated No server response has this shape: `get_usage` sends
 * `mcp_calls_per_day` as `{used, limit}`, now typed {@link UsageQuota}.
 * Kept so existing imports compile.
 */
export interface UsageQuotaLimitOnly {
  limit: number;
}

/**
 * How far a Free workspace is over its capacity (memory-cloud v0.99.0+,
 * #1941) — the Python SDK's `CapacityLock`.
 *
 * While the workspace is locked, search and saving throw
 * `KaguraCapacityLockedError`; listing, deleting, export and usage keep
 * working. `over_*` is 0 on an axis that is within its limit. Every field
 * is optional so a reply that leaves one out still reads.
 */
export interface CapacityLock {
  /** Live memories in the workspace. */
  memory_count?: number | null;
  /** The effective memory limit. */
  memory_limit?: number | null;
  /** Memories to remove to unlock. */
  over_memories?: number | null;
  /** File bytes the owner can still delete. */
  used_bytes?: number | null;
  /** The effective storage limit in bytes. */
  storage_limit_bytes?: number | null;
  /** File bytes to remove to unlock. */
  over_bytes?: number | null;
  /** The web page to clean up or re-subscribe. Absent on MCP from memory-cloud v0.221.0 (#3328). */
  cleanup_url?: string | null;
  /**
   * The server's next step: how much to remove and what still works (MCP
   * `get_usage`).
   */
  help?: string | null;
  /**
   * When the workspace's data is deleted if it is still over capacity, an
   * ISO-8601 UTC timestamp (REST `GET /api/v1/workspace/usage/current`
   * only, memory-cloud v0.102.0+). `null` until the daily sweep has seen
   * it and while the deployment cannot purge; it may move later (v0.126.0,
   * #1971).
   */
  purge_at?: string | null;
}

/** Workspace usage and quota information. */
export interface UsageInfo {
  plan: string;
  memories: UsageQuota;
  contexts: UsageQuota;
  members: UsageQuota;
  /** `used` counts today's MCP calls. */
  mcp_calls_per_day: UsageQuota;
  /**
   * `null` unless the workspace is over its Free capacity (memory-cloud
   * v0.99.0+); absent on older servers.
   */
  capacity_lock?: CapacityLock | null;
  /**
   * The workspace's pool of stored conversation turns (memory-cloud
   * v0.193.0+, #3091): live stored turns against the plan's
   * `turn_memory_limit`. Present only when the deployment stores turns for
   * the workspace's plan or the workspace holds some; absent on older
   * servers. From memory-cloud v0.200.0 (memory-cloud#3147) "stores turns"
   * means the `STORE_TURNS_ENABLED` switch, the turn retention job and the
   * user-fact mark all on and, where the mark is plan-gated, a plan that
   * has the mark ({@link ServerFeatures.store_turns} is the deployment half);
   * before, the switch alone decided. Stored turns never count in
   * {@link memories}.
   */
  turn_memories?: UsageQuota;
}

/**
 * Hybrid search configuration for a context.
 *
 * `update_search_config` echoes every field under `config`, which
 * `updateSearchConfig()` returns typed. `get_context_info` does not
 * return the reinforce and routing fields (as of server v0.75.0), so they
 * are always absent from `ContextDetail.search_config`; read them from
 * that echo instead.
 *
 * The content-chunk fields are absent (`null` in the Python SDK's model)
 * when the reply did not carry them: a server older than the field, or a
 * surface that does not send it. The recall LLM selector's
 * `llm_selector_*` keys (memory-cloud v0.115.0 to v0.191.x; removed in
 * v0.192.0, #3077) are no longer fields of this model: a reply from an
 * older server that still carries them reads as before, and the model
 * dumps of the CLI leave them out. From memory-cloud
 * v0.178.0 (#2980) both replies also carry `fusion` and `fusion_effective`,
 * from v0.184.0 (#3014) `user_facts_lane` and from v0.190.0 (#3076)
 * `user_fact_mark_state` (each absent from an older server).
 */
export interface SearchConfig {
  /** @default 0.6 */
  semantic_weight?: number;
  /** @default 0.4 */
  bm25_weight?: number;
  /** @default 3 */
  fetch_factor?: number;
  /** @default false */
  use_rerank?: boolean;
  /** Known values: `voyage`, `cohere`, `self_hosted`. */
  reranker_provider?: string | null;
  reranker_model?: string | null;
  /** Bounded adoption + feedback re-rank. New contexts start enabled. */
  reinforce_enabled?: boolean;
  /** Bound on the reinforce adjustment, range 0.0-0.5. @default 0.15 */
  reinforce_max_boost?: number;
  /** Count only host-arbitrated feedback toward reinforce. @default false */
  reinforce_require_host_arbitration?: boolean;
  /**
   * Query-intent router: `off`, `log_only`, or `active`. Typed `string`
   * (not a literal union) for forward compatibility; the request-side
   * option uses the closed enum. @default "off"
   */
  routing_mode?: string;
  /**
   * The stored content-chunk opt-in (memory-cloud v0.110.0+, #2015): long
   * `content` (1,500+ characters) is embedded as chunk vectors, so memory
   * content — not only summaries — goes to the embedding and rerank
   * providers.
   */
  content_chunks_enabled?: boolean | null;
  /**
   * Whether the stored flag is acted on: a vector store that keeps chunks
   * (not LanceDB) and, where the deployment gates chunks by plan, a plan
   * slot (v0.113.0+, #2103).
   */
  content_chunks_effective?: boolean | null;
  /** The plan's `max_content_chunk_contexts`; `null` when not gated by plan (v0.113.0+). */
  content_chunks_limit?: number | null;
  /** Contexts of the workspace with the flag on (v0.113.0+). */
  content_chunks_in_use?: number | null;
  /**
   * Why the toggle cannot be turned on, or the chunks are inactive:
   * `unsupported`, `plan`, `cap` or `permission` (v0.113.0+). Typed
   * `string`, so a newer reason passes.
   */
  content_chunks_disabled_reason?: string | null;
  /** Whether the caller may change the flag (v0.112.0+). */
  content_chunks_can_change?: boolean | null;
  /** Whether the vector store keeps chunk vectors — `false` on LanceDB (v0.112.0+). */
  content_chunks_supported?: boolean | null;
  /** Long memories still waiting for their chunks; 0 while the flag is off (v0.112.0+). */
  content_chunks_backfill_pending?: number | null;
  /** Where content goes with chunks on: `openai` or `self_hosted` (v0.112.0+). */
  embedding_provider?: string | null;
  /**
   * The stored hybrid fusion choice (memory-cloud v0.178.0+, #2980):
   * `auto` (the default, also for a context that never set it), `rrf` or
   * `weighted`. Typed `string`, so a newer value passes; absent from an
   * older server. Sent by `updateSearchConfig`'s `config` and
   * `getContextInfo`'s `search_config`.
   */
  fusion?: string | null;
  /**
   * The fusion a hybrid recall over this context uses now: the stored
   * `rrf` / `weighted`, or for `auto` `weighted` when the weights are not
   * 0.6 / 0.4 and else the deployment's `HYBRID_FUSION` (`weighted`, `rrf`
   * or `keyword_floor`). Read `fusion`, never this, before writing the
   * setting back: echoing a resolved value would pin it and drop `auto`.
   */
  fusion_effective?: string | null;
  /**
   * The user facts lane switch (memory-cloud v0.184.0+, #3014; `false` by
   * default): with it on, a recall of this context also returns a few
   * memories about the user (two unless {@link user_facts_lane_rows} is set)
   * under {@link RecallResponse.user_facts}: rows
   * typed `fact` (whoever wrote them) and, where the deployment marks
   * memories about the user (memory-cloud v0.189.0+), the caller's own rows
   * of any type (written by the caller or an account linked to it, never
   * another member's). Absent from an older server.
   * Sent by `updateSearchConfig`'s `config` and `getContextInfo`'s
   * `search_config`.
   */
  user_facts_lane?: boolean | null;
  /**
   * The context's user-fact mark setting (memory-cloud v0.193.0+, #3095):
   * `"auto"` (the default, also for a context that never set it: the mark
   * runs while `user_facts_lane` is on, where the deployment runs it) or
   * `"off"` (no memory of the context goes to the judge model for the
   * mark, and the lane returns `fact` memories only). Set with
   * `updateSearchConfig({ userFactMark })`. Typed `string`, so a newer
   * value passes; absent from an older server. Sent by
   * `updateSearchConfig`'s `config` and `getContextInfo`'s
   * `search_config`.
   */
  user_fact_mark?: string | null;
  /**
   * Whether the deployment runs the user-fact mark for this context's
   * workspace (memory-cloud v0.190.0+, #3076), so whether
   * {@link RecallResponse.user_facts} can hold rows other than `fact`:
   * `"off"` (the deployment does not run the mark), `"on"` (memories of
   * this context are judged while `user_facts_lane` is on, subject to the
   * deployment's daily cap), `"plan"` (the mark is a plan feature and the
   * workspace's plan lacks it: the lane returns `fact` memories only and no
   * memory text goes to the judge model) or, from v0.193.0 (#3095),
   * `"context_off"` (the mark is available for the workspace and this
   * context's {@link user_fact_mark} is `"off"`: likewise `fact` only and
   * nothing judged). `"off"` and `"plan"` come first: a context set to
   * `"off"` reports them where they apply. Typed `string`, so a newer value
   * passes; a client that matches it exhaustively should accept
   * `"context_off"`. Computed by the server, never sent: it does not
   * depend on `user_facts_lane`. Left out of `updateSearchConfig`'s `config` and
   * `getContextInfo`'s `search_config` when the server could not determine
   * it (the REST search config sends `null` then), and absent from an
   * older server.
   */
  user_fact_mark_state?: string | null;
  /**
   * The user facts lane's row cap, 1-20 (memory-cloud v0.212.0+,
   * memory-cloud#3245). Present only when set; without it the lane returns
   * at most two rows. In `getContextInfo`'s `search_config` only, as are the
   * two fields below: `updateSearchConfig` neither takes nor echoes them
   * (they are set in the web UI or over REST).
   */
  user_facts_lane_rows?: number;
  /**
   * The user facts lane's cap in characters of memory text, 500-20,000
   * (memory-cloud v0.212.0+, memory-cloud#3245). Present only when set.
   */
  user_facts_lane_chars?: number;
  /**
   * Why each experimental Sleep job switch of the context does or does not
   * take effect (memory-cloud v0.213.0+, memory-cloud#3245): the switch
   * (`sleep_lane_picker`, `sleep_lane_questions`, `sleep_topic_bundles`) to
   * a state such as `"on"`, `"deployment_off"`, `"sleep_off"`,
   * `"lane_off"`, `"not_private"` or `"not_writable"`. Only the switches
   * that are on are named; absent when none is. Plain strings, so a newer
   * job or state passes.
   */
  sleep_jobs?: Record<string, string>;
}

/** Context metadata returned by `get_context_info`. */
export interface ContextDetail {
  id: string;
  name: string;
  display_name?: string | null;
  summary?: string | null;
  usage_guide?: string | null;
  /** @default true */
  is_private?: boolean;
  /** @default false */
  is_locked?: boolean;
  embedding_model?: string | null;
  embedding_dimensions?: number | null;
  search_config?: SearchConfig;
  /**
   * The stored-turn block (memory-cloud v0.193.0+, #3091), from
   * `getContextInfo` and `bootstrap`: present only while the context's
   * `store_turns` setting is on. **A missing key (or `null`) means: do not
   * send turns.** Send them only when {@link StoreTurnsBlock.send} is
   * `true`. `bootstrap` reads the block fail-open, as the Python SDK does:
   * one it cannot read is `null`.
   */
  store_turns?: StoreTurnsBlock | null;
}

/**
 * `context.store_turns` of `get_context_info` and `bootstrap` (memory-cloud
 * v0.193.0+, #3091), sent only while the context's setting is on.
 *
 * The contract for a client that stores turns (the server's guide topic
 * `store_turns`): read the block once per session; send only when `send`
 * is `true`; one `remember` per finished turn with `type` set to
 * {@link type}, the turn unchanged as `content` and a short `summary` (no
 * pin, guardrail, supersede or link); stop for the session on a
 * `KaguraStoreTurnsOffError` (memory-cloud v0.195.0+; the lint code
 * `store_turns_off` on v0.193.0 – v0.194.x), a refusal with
 * `KaguraFeatureNotAvailableError.storeTurnsPaused`, or a
 * `KaguraQuotaError` whose `quotaType` is `turn_memories` or
 * `turns_per_day`. Only a person turns the setting on, in the web UI.
 */
export interface StoreTurnsBlock {
  /** Always `true`: the block is sent only while the setting is on. */
  enabled: boolean;
  /** Whether a client sends turns now: the setting is on and in effect. */
  send: boolean;
  /**
   * Why `send` is `false`: `"deployment"` or `"plan"` (turn storage is
   * paused). Absent while `send` is `true`. Typed `string`, so a newer
   * value passes.
   */
  reason?: string | null;
  /** The memory type a turn is written as (`"conversation"`). */
  type: string;
  /** The context's effective retention period in days. */
  retention_days: number;
  [key: string]: unknown;
}

/**
 * The `store_turns` setting of a context, as REST
 * `GET` / `PUT /api/v1/contexts/{id}/store-turns` answers it (memory-cloud
 * v0.193.0+, #3091) — `KaguraClient.getStoreTurns` / `setStoreTurns`.
 */
export interface StoreTurns {
  /** The stored setting. */
  enabled: boolean;
  /** Enabled and in effect: a client sends turns now. */
  send: boolean;
  /**
   * Why `send` is `false`: `"off"` (the setting is off), `"deployment"` or
   * `"plan"` (on, but paused); `null` while `send` is `true`.
   */
  reason?: string | null;
  /** The memory type a client sends a turn as (`"conversation"`). */
  type: string;
  /** The effective retention period in days. */
  retention_days: number;
  /** The context's own retention period; `null` while it uses the deployment's default. */
  turn_retention_days?: number | null;
  /** The deployment's default retention period in days. */
  retention_default_days: number;
  /** Days a removed turn stays restorable before it is erased. */
  tombstone_grace_days: number;
  /** When the setting last changed (ISO 8601), or `null`. */
  changed_at?: string | null;
  /** Who changed the setting last, or `null`. */
  changed_by?: string | null;
  /** Live stored turns in the context. */
  turn_count: number;
  /**
   * Of {@link turn_count}, the stored turns the user-fact mark has not
   * judged yet (memory-cloud v0.194.0+, #3098): refused by the mark's daily
   * cap, or its call got no answer. A daily catch-up job judges them later;
   * the count says they are waiting, not that each one will be judged.
   * Absent from a server before v0.194.0.
   */
  unjudged_count?: number | null;
  /**
   * The deployment's `TURN_UNJUDGED_HOLD_DAYS` (memory-cloud v0.194.0+,
   * #3098; default 7): days past the retention period that a turn not
   * judged yet is kept, where the mark runs for the context, so that the
   * catch-up can still judge it. `0` means such a turn is removed at the
   * period. Absent from a server before v0.194.0.
   */
  unjudged_hold_days?: number | null;
  /** Whether this caller could turn it on now (read without locks; the `PUT` decides again). */
  can_change: boolean;
  /**
   * Why `can_change` is `false`: `"permission"`, `"deployment"`,
   * `"not_private"`, `"share_key"`, `"plan"`, `"mark_off"` (the context's
   * `user_fact_mark` is `off`) or, from memory-cloud v0.195.0 (#3104),
   * `"web_session"`: this caller may, but only from a web session, so an
   * API key or an OAuth access token (every SDK credential) reads it when
   * nothing else blocks turning it on. `null` otherwise. Typed `string`, so
   * a newer value passes.
   */
  disabled_reason?: string | null;
  /**
   * Whether this caller could turn it off now (memory-cloud v0.195.0+,
   * #3104): always for the person whose private context it is, also while
   * the workspace is over its capacity. Absent from an older server.
   */
  can_turn_off?: boolean;
  /** The notice a person reads before turning it on in the web UI. */
  notice: string;
  /**
   * The notice's version, a plain string (memory-cloud v0.193.0 sent `"1"`,
   * v0.194.0 `"2"`, v0.195.0 `"3"`; it changes whenever the notice text
   * does). Contexts turned on under an older version stay on.
   */
  notice_version: string;
  /**
   * Other settings the `PUT` changed: `["user_facts_lane"]` when turning
   * the setting on turned the lane on. `[]` otherwise.
   */
  also_changed?: string[];
  [key: string]: unknown;
}

/**
 * The reply of `update_context(store_turns=true)` without a current
 * acknowledgement on memory-cloud v0.193.0 – v0.194.x (#3091): nothing in
 * the call was applied.
 *
 * @deprecated memory-cloud v0.195.0 (#3104) no longer sends it, and SDK
 *   0.25.0 no longer turns the setting on, so `updateContext` does not
 *   return it. Kept so that code which imports the type still compiles;
 *   it will be removed in a later release.
 */
export interface StoreTurnsNoticeReply {
  status: "notice";
  notice: string;
  notice_version: string;
  message?: string;
  [key: string]: unknown;
}

/** Workspace metadata in context info response. */
export interface WorkspaceInfo {
  id: string;
  name: string;
  description?: string | null;
}

/**
 * `ContextStats.user_facts_lane` (memory-cloud v0.212.0+,
 * memory-cloud#3245): what the context's user facts lane can return,
 * against its caps. Keys a newer server adds pass through.
 */
export interface UserFactsLaneStats {
  /** Rows the lane can return for this caller. */
  rows: number;
  /** Their characters of memory text. */
  chars: number;
  /** Of {@link rows}, those typed `fact`. */
  fact_rows: number;
  /** The caller's own marked rows; present only where the lane reads the user-fact mark. */
  marked_rows?: number;
  /** The row cap: two unless {@link SearchConfig.user_facts_lane_rows} is set. */
  max_rows: number;
  /** {@link SearchConfig.user_facts_lane_chars}, when set. */
  max_chars?: number;
  /** `true` when either cap is passed; absent otherwise. */
  over_cap?: boolean;
  /** The caller's `fact` rows Sleep's lane picker typed (v0.213.0+, experimental); absent when none. */
  picked?: number;
  /** The caller's `fact` rows a yes to a Sleep question confirmed (v0.213.0+, experimental); absent when none. */
  confirmed?: number;
  /** Sleep's open questions about the caller's memories here (v0.213.0+, experimental); absent when none. */
  questions_open?: number;
  [key: string]: unknown;
}

/** Memory statistics for a context. */
export interface ContextStats {
  total_memories: number;
  /** @default 0 */
  working_memories?: number;
  /** @default 0 */
  persistent_memories?: number;
  /**
   * Live stored conversation turns in the context (memory-cloud v0.193.0+,
   * #3091; included in `total_memories`). Present only when there are any.
   */
  turn_memories?: number;
  /**
   * Of {@link turn_memories}, the stored turns the user-fact mark has not
   * judged yet (memory-cloud v0.194.0+, #3098). Present only when above 0;
   * the count does not promise a judgement.
   */
  turns_unjudged?: number;
  /**
   * The user facts lane's size against its caps (memory-cloud v0.212.0+,
   * memory-cloud#3245). Present only while the lane is on and a cap is set
   * or, from v0.213.0, Sleep's lane picker or questions are on; never for
   * an agent-bound credential.
   */
  user_facts_lane?: UserFactsLaneStats;
  /**
   * The topic bundles Sleep built from the caller's memories here
   * (memory-cloud v0.213.0+, memory-cloud#3245, experimental). This and
   * {@link topic_bundles_stale} are present only while the job is on, for
   * the person's own credential.
   */
  topic_bundles?: number;
  /** Of {@link topic_bundles}, those a recall does not serve until the next Sleep pass. */
  topic_bundles_stale?: number;
  details?: Record<string, unknown> | null;
}

/** Full response from `get_context_info`. */
export interface ContextInfo {
  /** @default "success" */
  status?: string;
  context: ContextDetail;
  workspace?: WorkspaceInfo | null;
  stats?: ContextStats | null;
  instructions?: string | null;
  /**
   * The context's tool guardrails, trimmed for session start (server
   * v0.74.0+) — the lane for MCP clients without tool hooks.
   *
   * Three states, and they mean different things: the key is **absent**
   * when the endpoint URL carries `?guardrails=off` (a hook client that
   * gets guardrails at the call) or the server predates it; it is
   * **`null`** when the server's guardrail read failed, which is not the
   * same as "no guardrails"; otherwise it is a {@link ContextGuardrails}.
   */
  guardrails?: ContextGuardrails | null;
}

// ---------------------------------------------------------------------------
// Context directory (server v0.73.0+, SDK issue #42)
// ---------------------------------------------------------------------------

/**
 * One entry in a `list_contexts` response.
 *
 * Since server v0.73.0 the default item is the slim name→id row
 * (`id`, `name`, `is_private`, `is_locked`, `last_used_at`). Everything
 * else is opt-in and absent unless its flag was sent: `summary` with
 * `include_summary` (capped at 300 characters) or `include_details` (full,
 * plus `embedding_model`), and `memory_count` with `include_stats`.
 */
export interface ContextListItem {
  id: string;
  name: string;
  is_private: boolean;
  is_locked: boolean;
  /** ISO 8601 datetime string; `null` for a context never used. */
  last_used_at?: string | null;
  summary?: string | null;
  /** Present, and `true`, only on a summary preview that was cut. */
  summary_truncated?: boolean;
  embedding_model?: string | null;
  memory_count?: number;
}

/**
 * Response from `list_contexts`: the contexts the caller can see, most
 * recently used first.
 *
 * From server v0.169.0 the workspace is selected by the workspace-scoped
 * API key, then the MCP URL, then the user's current workspace. `count` is
 * the visible context count from v0.170.0 onward and workspace quota usage
 * on older servers. It is independent of `name_contains` and pagination.
 * `total` is the number of items on this page (v0.73.0+). `limit` and
 * `can_create` describe the whole workspace and can be absent without one.
 * `hint` can explain how to get access or create a context (v0.75.0+) or
 * why a workspace is full when fewer than `limit` contexts are visible (v0.170.0+).
 *
 * Since server v0.82.0 (memory-cloud#1743) the directory is paged: 100
 * contexts a page by default (20 with `include_details` and no
 * `name_contains`), or `listContexts({ limit })`, and a page also stops at
 * the server's 20,000-character budget. `has_more` says more contexts
 * follow; pass `next_cursor` back as `listContexts({ cursor })` for the
 * next page. Both are absent before v0.82.0.
 */
export interface ListContextsResponse {
  /** @default "success" */
  status?: string;
  contexts: ContextListItem[];
  count: number;
  total?: number;
  /** The plan's context maximum, not the page size `listContexts({ limit })` asked for. */
  limit?: number;
  can_create?: boolean;
  /**
   * With `nameContains`: how many contexts the filter matches across every
   * page (memory-cloud v0.207.0+, #3211), where `count` is every visible
   * context and `total` this page. Absent without a filter and on an older
   * server.
   */
  matched?: number;
  /** More contexts follow this page (server v0.82.0+). */
  has_more?: boolean;
  /** The `cursor` that returns the next page; `null` on the last one (server v0.82.0+). */
  next_cursor?: string | null;
  hint?: string;
  /**
   * How many usable workspaces the account has besides the listed one (not
   * a suspended one, nor one without a seat; memory-cloud v0.177.0+,
   * #2972). Present only when there are any; absent under a
   * workspace-scoped API key and when the server could not count them.
   */
  other_workspaces?: number;
  /**
   * A fixed text beside `other_workspaces` naming `list_workspaces` and
   * `listContexts({ workspaceId })` (v0.177.0+). The `?profile=google` /
   * `?profile=microsoft` views send the count without it.
   */
  workspaces_hint?: string;
}

/**
 * One workspace of {@link AccountWorkspaceList} (memory-cloud v0.177.0+,
 * #2972), as the Python SDK's `AccountWorkspace` reads it.
 */
export interface AccountWorkspace {
  /** The workspace UUID: pass it as `listContexts({ workspaceId })`. */
  id: string;
  name: string;
  /** The account's role there (`owner` / `admin` / `member` / `viewer`; a plain string). */
  role: string;
  /**
   * Whether it is this connection's workspace: a workspace-scoped API key's,
   * else the `/mcp/w/<id>` one, else the account's current one.
   */
  current: boolean;
  /** Whether `listContexts({ workspaceId: id })` lists it now. */
  usable: boolean;
  /**
   * The error code that call would answer when `usable` is false:
   * `workspace_suspended` (the workspace slot is suspended) or
   * `feature_not_available` (no seat on its plan); a plain string, so a
   * newer reason passes. `null` when usable (the server leaves it out).
   */
  reason?: string | null;
}

/**
 * The `list_workspaces` reply (memory-cloud v0.177.0+, #2972), as the
 * Python SDK's `AccountWorkspaceList` reads it: the workspaces the account
 * is a member of (deleted ones left out), by name.
 */
export interface AccountWorkspaceList {
  /** @default "success" */
  status?: string;
  workspaces: AccountWorkspace[];
  /** The number listed. */
  total?: number | null;
}

// ---------------------------------------------------------------------------
// Embedding status models (v0.6.1)
// ---------------------------------------------------------------------------

/**
 * Info about a memory with failed embedding.
 *
 * `updated_at` is the memory's last edit (`null` when it was never
 * edited), not the failure time. Since memory-cloud v0.120.0 (#2095) a run
 * whose claim expired on every retry ends `failed` with `embedding_error`
 * starting `claim_expired:`; an admin retry resets it.
 */
export interface FailedMemoryInfo {
  id: string;
  summary: string;
  embedding_error?: string | null;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  updated_at?: string | null;
  /**
   * When the embedding last failed (memory-cloud v0.95.0+, #1868); the
   * server lists the failures latest first by it. `null` on older servers
   * and for a row that failed before the server kept that clock. ISO 8601
   * datetime string.
   */
  embedding_attempted_at?: string | null;
}

/** Embedding queue status for the workspace. */
export interface EmbeddingStatus {
  total: number;
  by_status: Record<string, number>;
  failed_memories: FailedMemoryInfo[];
}

// ---------------------------------------------------------------------------
// Memory stats models (v0.6.1)
// ---------------------------------------------------------------------------

/** Per-memory usage statistics. */
export interface MemoryStatItem {
  id: string;
  summary: string;
  type: string;
  importance: number;
  scope: string;
  /**
   * @deprecated Server v0.34.0 (#1046) dropped this always-zero column and
   * no longer sends it; read {@link MemoryStatItem.reference_count} or
   * {@link MemoryStatItem.access_count} instead.
   */
  use_count?: number;
  /** Surfacing count: recall results, explore and reference all count. */
  access_count: number;
  /** Adoption count: only reference() counts (server v0.34.0+, #1046). */
  reference_count?: number;
  /** ISO 8601 datetime string. */
  last_used_at?: string | null;
  embedding_status: string;
  /** ISO 8601 datetime string. */
  created_at: string;
}

/** Response from memory-stats endpoint. */
export interface MemoryStatsResponse {
  memories: MemoryStatItem[];
  total: number;
  sort_by: string;
  sort_order: string;
}

// ---------------------------------------------------------------------------
// Memory list (SDK issue #143; server origin memory-cloud #580)
// ---------------------------------------------------------------------------

/**
 * A single memory row in a paginated `list_memories` response.
 *
 * Mirrors the server's `MemoryListItem` wire shape. `created_at` /
 * `updated_at` are ISO 8601 strings (`Z`-tagged) on the wire.
 */
export interface MemoryListItem {
  id: string;
  summary: string;
  type: string;
  scope: string;
  importance: number;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  updated_at: string;
  /**
   * The memory's `details.location` coordinates, without `label` or
   * `text` (server v0.54.0+); `null` when it has none.
   */
  location?: MemoryListItemLocation | null;
  /**
   * When the fact held — the memory's `details.observed_at` (memory-cloud
   * v0.127.0+, #2330) — as the text the server stores, at the precision
   * its writer gave: a date `YYYY-MM-DD` or a UTC datetime
   * `YYYY-MM-DDTHH:MM:SSZ`. It is not parsed into a `Date`, because the
   * two forms are not the same value: the server sorts and filters a date
   * as the start of that UTC day (`2024-03-07` as `2024-03-07T00:00:00Z`),
   * while an exact match on `2024-03-07` finds the date form only. Pad a
   * date with `T00:00:00Z` before comparing it with a datetime. `null`
   * when the memory has none; absent on older servers.
   */
  observed_at?: string | null;
  /** The client registration that created the memory: {@link ReferenceMemory.source_ref}. */
  source_ref?: string;
  /**
   * The memory's tags; `[]` when it has none. Absent on a server before
   * v0.231.0 (memory-cloud#3376), as are the five fields below: a row
   * without this key comes from a server that ignored the date bounds of
   * `listMemories`.
   */
  tags?: string[];
  /** The context the memory belongs to; `null` for a memory without one (v0.231.0+). */
  context_id?: string | null;
  /**
   * `"always"` (pinned), `"on_recall"` or `"on_trigger"` (v0.231.0+). Typed
   * `string`, so a newer value passes.
   */
  delivery_mode?: string;
  /** The day the memory's event began, `YYYY-MM-DD`; `null` without event dates (v0.231.0+). */
  event_start?: string | null;
  /**
   * The day the event ended, `YYYY-MM-DD`, equal to `event_start` for a
   * one-day event; `null` without event dates (v0.231.0+).
   */
  event_end?: string | null;
  /**
   * How many measurements are stored with the memory (v0.231.0+ on this
   * route): {@link RecallResult.measurement_count}. Absent when there are
   * none, never `0` or `null`.
   */
  measurement_count?: number;
}

/**
 * WHERE-axis coordinates of a {@link MemoryListItem} (server v0.54.0+,
 * memory-cloud #1334), from the memory's `details.location`. The list
 * carries no `label`: read it from `details` with `reference()`.
 */
export type MemoryListItemLocation = Pick<MemoryLocation, "lat" | "lon">;

/** Paginated response from `list_memories` (`GET /api/v1/memory/list`). */
export interface MemoryListResponse {
  memories?: MemoryListItem[];
  total: number;
  has_more: boolean;
}

// ---------------------------------------------------------------------------
// Measurement lane — the HOW-MUCH axis (server v0.54.0+, memory-cloud #1333)
// ---------------------------------------------------------------------------

/**
 * `recallSeries` bucket sizes (request side only): the response echoes
 * the period as a plain string, so a server that grows the set still
 * parses.
 */
export type MeasurementPeriod = "day" | "week" | "month";

/**
 * `recallSeries` per-bucket aggregates (request side only). `"last"` is
 * the most recent value in the bucket by `measured_at`.
 */
export type MeasurementAggregate = "avg" | "min" | "max" | "sum" | "count" | "last";

/**
 * One observation as `recordMeasurement` stored it.
 *
 * Measurements are a lane separate from memories: never embedded, never
 * returned by `recall()`, never merged or rewritten by Sleep
 * consolidation. Keys come in the Python model's order; fields the model
 * does not name are dropped.
 */
export interface MeasurementResult {
  /** `"success"`, also when the server leaves it out. */
  status: string;
  measurement_id: string;
  metric: string;
  /**
   * The observation time stored, as the server sent it: ISO 8601,
   * `Z`-tagged UTC, "now" when the call left it out.
   */
  measured_at: string;
  /** Exact `NUMERIC` at rest, a float on the wire. */
  value: number;
  /** `null` when the observation has no unit. */
  unit: string | null;
}

/** One non-empty time bucket of a {@link MeasurementSeries}. */
export interface SeriesBucket {
  /** The UTC start of the period, ISO 8601 as the server sent it. */
  bucket: string;
  /** The aggregate over the bucket (a float, even for `agg: "count"`). */
  value: number;
  /** Observations in the bucket. */
  count: number;
}

/**
 * A metric's series, bucketed by `period` and aggregated by `agg`.
 * Keys come in the Python model's order; fields it does not name are
 * dropped.
 */
export interface MeasurementSeries {
  /** `"success"`, also when the server leaves it out. */
  status: string;
  metric: string;
  /** The period the server applied, its default included. */
  period: string;
  /** The aggregate the server applied, its default included. */
  agg: string;
  /** Non-empty buckets, oldest first; `[]` for an empty window. */
  series: SeriesBucket[];
  /**
   * The number of buckets, not of observations: sum `series[].count`
   * for those.
   */
  count: number;
}

/**
 * Which units `listMeasurements` returns (request side only): `"all"`,
 * `"unitless"` (recorded without a unit) or `"exact"` (the `unit` given).
 */
export type MeasurementUnitMode = "all" | "unitless" | "exact";

/**
 * One series of a context, from `listMeasurementMetrics` (memory-cloud
 * v0.225.0+, memory-cloud#3344): an exact `(metric, unit)` pair. Units are
 * never merged or converted, so `kg`, `KG` and no unit are three rows.
 */
export interface MeasurementMetric {
  metric: string;
  /** `null` for the observations recorded without a unit. */
  unit: string | null;
  /** The pair's observations the caller can read and the filters match. */
  count: number;
  /** The value observed last (of equal times, the highest id). */
  latest_value: number;
  /** When it was observed, ISO 8601 as the server sent it. */
  latest_measured_at: string;
}

/**
 * One page of the series a context holds, by metric then unit in byte
 * order, unitless first. Keys come in this order; fields not named here
 * are dropped.
 */
export interface MeasurementMetricList {
  /** `"success"`, also when the server leaves it out. */
  status: string;
  metrics: MeasurementMetric[];
  /** Rows on this page, not a total. */
  count: number;
  has_more: boolean;
  /** Opaque; the `cursor` of the next page, `null` on the last. */
  next_cursor: string | null;
}

/**
 * One stored observation, from `listMeasurements` (memory-cloud v0.225.0+,
 * memory-cloud#3344). Its `details` are not returned.
 */
export interface MeasurementObservation {
  /** The `measurement_id` the write returned. */
  id: string;
  metric: string;
  value: number;
  /** `null` when the observation has no unit. */
  unit: string | null;
  /** ISO 8601 as the server sent it. */
  measured_at: string;
  /**
   * The memory the observation was stored with (`remember`'s
   * `observations`, memory-cloud#3345); `null` for one from
   * `recordMeasurement`.
   */
  memory_id: string | null;
}

/**
 * One page of observations, newest first (of equal times, the highest id
 * first). Keys come in this order; fields not named here are dropped.
 */
export interface MeasurementList {
  /** `"success"`, also when the server leaves it out. */
  status: string;
  measurements: MeasurementObservation[];
  /** Rows on this page, not a total. */
  count: number;
  has_more: boolean;
  /** Opaque; the `cursor` of the next page, `null` on the last. */
  next_cursor: string | null;
}

// ---------------------------------------------------------------------------
// Duplicate detection models (v0.6.1)
// ---------------------------------------------------------------------------

/** Memory info for duplicate pair display. */
export interface DuplicateMemoryInfo {
  id: string;
  summary: string;
  type: string;
  /** ISO 8601 datetime string. */
  created_at: string;
}

/** A pair of similar memories. */
export interface DuplicatePair {
  memory_a: DuplicateMemoryInfo;
  memory_b: DuplicateMemoryInfo;
  similarity: number;
}

/** Response from duplicate detection endpoint. */
export interface DuplicatesResponse {
  pairs: DuplicatePair[];
  total_pairs: number;
  threshold: number;
  memories_scanned: number;
}

// ---------------------------------------------------------------------------
// Resource Token models
// ---------------------------------------------------------------------------

/** Request model for creating a resource token. */
export interface ResourceTokenCreate {
  /** 1-255 characters. */
  resource_id: string;
  description?: string | null;
  /** Range 1-10000. @default 1000 */
  quota_events_per_hour?: number;
}

/** Request model for updating a resource token. */
export interface ResourceTokenUpdate {
  description?: string | null;
  /** Range 1-10000. */
  quota_events_per_hour?: number | null;
}

/** Resource token metadata (no plaintext token). */
export interface ResourceTokenResponse {
  /** An integer before memory-cloud v0.89.0, an opaque `rtok_…` string from v0.89.0 on. */
  id: number | string;
  resource_id: string;
  description?: string | null;
  quota_events_per_hour: number;
  created_by?: string | null;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  last_used_at?: string | null;
  is_active: boolean;
  status: "active" | "revoked";
}

/** Resource token creation response (includes plaintext token, shown once). */
export interface ResourceTokenCreateResponse extends ResourceTokenResponse {
  token: string;
}

/** Paginated list of resource tokens. */
export interface PaginatedResourceTokensResponse {
  tokens: ResourceTokenResponse[];
  total: number;
  limit: number;
  offset: number;
}

/**
 * Atomic resource setup response (server v0.14+).
 *
 * Returned by `setup_resource`, which creates a Context, Resource entity,
 * and ingestion token in a single transaction. The plaintext `token` is
 * shown only once — save it immediately.
 */
export interface ResourceSetupResponse {
  context_id: string;
  context_name: string;
  resource_id: string;
  token: string;
  /** An integer before memory-cloud v0.89.0, an opaque `rtok_…` string from v0.89.0 on. */
  token_id: number | string;
  warning?: string | null;
}

/** Request model for resource event ingestion. */
export interface ResourceEventRequest {
  op: "upsert" | "delete";
  /** 1-255 characters. */
  doc_id: string;
  /** Minimum 1. */
  version?: number | null;
  payload?: Record<string, unknown> | null;
  /** 1-255 characters. */
  idempotency_key?: string | null;
  event_metadata?: Record<string, unknown>;
  /** Range 0.0-1.0. */
  importance?: number | null;
}

/** Response from single event ingestion. */
export interface ResourceEventResponse {
  /** @default "success" */
  status?: string;
  event_id: number;
  /** @default true */
  queued?: boolean;
  estimated_indexing_time_seconds?: number | null;
}

/** Request model for batch event ingestion (1-100 events). */
export interface ResourceEventBatchRequest {
  events: ResourceEventRequest[];
}

/** Response from batch event ingestion. */
export interface ResourceEventBatchResponse {
  /** @default "success" */
  status?: string;
  created_count: number;
  /** @default 0 */
  failed_count?: number;
  event_ids?: number[];
  errors?: Record<string, unknown>[];
}

/**
 * A single ingested event row returned by `list_resource_events`.
 *
 * Mirrors the server's `ResourceEventRecord` for
 * `GET /api/v1/resources/{resource_id}/events`. This is the full read
 * shape — distinct from `ResourceEventItem`, the 5-field minimal row
 * embedded in `IndexerStatusResponse.recent_events`.
 */
export interface ResourceEventRecord {
  /**
   * The event's BigInt id as a decimal string, so it keeps its precision
   * above 2^53 - 1. Unlike {@link ResourceEventItem.id}, which is a number.
   */
  id: string;
  op: "upsert" | "delete";
  doc_id: string;
  version?: number | null;
  idempotency_key?: string | null;
  importance?: number | null;
  /** ISO 8601 datetime string. */
  created_at?: string | null;
  payload?: Record<string, unknown> | null;
  event_metadata?: Record<string, unknown> | null;
  payload_bytes?: number | null;
  /** True when the server truncated `payload` for size. @default false */
  payload_truncated?: boolean;
}

/**
 * Paginated resource events response.
 *
 * Mirrors the server's `ResourceEventsResponse`: a page of events plus an
 * opaque `next_cursor` (`null` on the last page). Pass the cursor back to
 * `list_resource_events` to page forward. Unlike the `limit`/`offset`
 * token list, events use `limit`/`cursor` pagination.
 */
export interface ResourceEventsListResponse {
  events?: ResourceEventRecord[];
  next_cursor?: string | null;
}

/** Resource impact statistics per resource_id. */
export interface ResourceImpactResponse {
  resource_id: string;
  token_count: number;
  memory_count: number;
  current_schema_version?: number | null;
}

/** Field metadata definition within a resource schema. */
export interface FieldDefinition {
  name: string;
  type: "text" | "number" | "boolean" | "date" | "array" | "object";
  description: string;
  /** @default "public" */
  classification?: "public" | "internal" | "pii" | "confidential";
  /** @default "" */
  index_hint?: string;
  unit?: string | null;
  enum_values?: string[] | null;
  example?: string | null;
  /** @default false */
  required?: boolean;
}

/** Resource schema with field definitions (schema registry). */
export interface ResourceSchemaResponse {
  resource_id: string;
  schema_version: number;
  field_definitions: FieldDefinition[];
  /** ISO 8601 datetime string. */
  created_at: string;
}

// ============================================================================
// Resource list (workspace-scoped, server v0.14+)
// ============================================================================

/**
 * Single resource entry in the workspace resource list.
 *
 * `context_id` and `context_name` are `null` for a resource whose contexts
 * have all been deleted while it still holds active tokens (server
 * v0.94.0+, kagura-ai/memory-cloud#1863): the server lists such a row only
 * so those tokens stay reachable (`ResourceClient.listTokens`), and
 * revoking the resource's last token (`ResourceClient.revokeToken`)
 * removes the row. `context_display_name` is `null` then too, and whenever
 * the context has no display name. The server resolves such a resource's
 * impact, schema and indexer-status reads through a live context, so they
 * answer 404: `getResourceImpact` and `getIndexerStatus` throw
 * `KaguraNotFoundError` and `getResourceSchema` returns `null`.
 * `listResourceEvents` still returns its events.
 */
export interface ResourceListItem {
  resource_id: string;
  context_id?: string | null;
  context_name?: string | null;
  context_display_name?: string | null;
  token_count: number;
  memory_count: number;
  current_schema_version?: number | null;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  updated_at: string;
}

/** Workspace resource list response (non-paginated; server caps at < 50). */
export interface ResourceListResponse {
  resources: ResourceListItem[];
  total: number;
}

// ============================================================================
// Indexer status (server v0.14+)
// ============================================================================

/**
 * Indexer job status. Mirrors the server-side CHECK constraint on
 * `indexer_state.job_status`.
 */
export type IndexerJobStatus = "idle" | "queued" | "running" | "failed";

/**
 * Reasons the indexer may record under `metrics.skipped_reason` when a run
 * was skipped. Server degrades unknown values to `null` on the wire.
 *
 * `memories_per_day_exceeded` (server v0.68.0+) means the workspace's daily
 * memory quota ran out; the batch waits for the UTC reset.
 * `plan_suspended` (the plan no longer carries this ingest) and
 * `memory_limit_exceeded` (the workspace memory limit is reached) arrived
 * in server v0.99.0 (memory-cloud #1939).
 */
export type IndexerSkippedReason =
  | "no_pending_events"
  | "schema_not_found"
  | "context_not_found"
  | "empty_valid_points"
  | "resource_entity_missing"
  | "memories_per_day_exceeded"
  | "plan_suspended"
  | "memory_limit_exceeded";

/** Per-run indexer metrics, flattened from the server JSONB column. */
export interface IndexerStateMetrics {
  /** @default 0 */
  applied_upserts?: number;
  /** @default 0 */
  applied_deletes?: number;
  /** @default 0 */
  errors?: number;
  /**
   * Events that failed and were neither run again nor cleared by an
   * operator, capped at 20 (memory-cloud v0.135.0+, #2254). An event below
   * `last_offset` is not retried: an operator rewinds the indexer to
   * replay it. Since v0.139.0 (#2477) the count stays until an operator
   * clears or rewinds it (v0.135.0-v0.138.x emptied it on the next clean
   * batch). `0` on older servers.
   *
   * @default 0
   */
  failed_events?: number;
  skipped_reason?: IndexerSkippedReason | null;
}

/** Indexer state snapshot for one resource. */
export interface IndexerState {
  job_status: IndexerJobStatus;
  /** ISO 8601 datetime string. */
  last_run_at?: string | null;
  /** ISO 8601 datetime string. */
  next_run_at?: string | null;
  active_version: number;
  last_offset: number;
  lag_seconds?: number | null;
  metrics: IndexerStateMetrics;
}

/** Single row in the indexer's recent ingest events list. */
export interface ResourceEventItem {
  id: number;
  op: "upsert" | "delete";
  doc_id: string;
  version?: number | null;
  /** ISO 8601 datetime string. */
  created_at?: string | null;
}

/**
 * Response body for `GET /api/v1/resources/{resource_id}/indexer-status`.
 *
 * `state` is `null` when the indexer has never run for this resource (the
 * endpoint still returns 200 in that case). A 404 means the resource slug
 * does not exist in the caller's workspace.
 */
export interface IndexerStatusResponse {
  resource_id: string;
  state?: IndexerState | null;
  recent_events?: ResourceEventItem[];
  /**
   * The resource's events the indexer has not applied yet (memory-cloud
   * v0.186.0+, memory-cloud#3038): those after `state.last_offset`, or all
   * of them when `state` is `null`; 0 once the indexer has caught up.
   * `null` when the server has no resource row for the slug
   * (`recent_events` is then empty). Absent from an older server, and left
   * out of the read then, so its reply reads and dumps as before.
   */
  pending_events?: number | null;
}

// ---------------------------------------------------------------------------
// Sleep Maintenance (issue #85)
// ---------------------------------------------------------------------------

/**
 * Lifecycle state of a Sleep Maintenance run.
 *
 * `degraded` (server v0.43.0+) is a run that finished although some of its
 * judge-LLM calls failed, or (v0.46.0+) although a phase failed; if the
 * judge calls all fail the run is `failed`. A degraded
 * run still made its changes, so it can be rolled back like a `completed`
 * one.
 */
export type SleepRunStatus =
  | "running"
  | "completed"
  | "degraded"
  | "failed"
  | "cancelled"
  | "rolled_back";

/**
 * Known values of {@link SleepReport.source} (memory-cloud v0.138.0+,
 * #2219).
 *
 * `sleep` is a Sleep Maintenance run; `analysis` is the row a Memory
 * Analysis run writes to record its LLM spend: no Sleep phase ran under
 * it, it has no Sleep actions and `rollback_sleep_run` refuses it with
 * `analysis_report` (v0.140.0+, #2547). Documents the known values only:
 * the field is typed `string`.
 */
export type SleepReportSource = "sleep" | "analysis";

/**
 * Summary of a Sleep Maintenance run, returned by `get_sleep_history`.
 *
 * `llm_calls_made` counts successful calls only since memory-cloud
 * v0.112.0 (#2060), so it reads lower than an older server's count for
 * the same traffic.
 */
export interface SleepReport {
  report_id: string;
  context_id?: string | null;
  status: SleepRunStatus;
  /** ISO 8601 datetime string. */
  started_at?: string | null;
  /** ISO 8601 datetime string. */
  completed_at?: string | null;
  memories_processed: number;
  edges_created: number;
  memories_merged: number;
  memories_promoted: number;
  llm_calls_made: number;
  llm_tokens_used: number;
  /**
   * Judge-LLM calls that raised, across all phases (server v0.43.0+). It
   * can be 0 on a `degraded` run whose grade came from a failed phase.
   * `null` (or absent) from servers older than v0.43.0, as the Python
   * SDK's `int | None` reads it, and in replies that carry `null`.
   *
   * @default null
   */
  llm_call_failures?: number | null;
  /**
   * `"sleep"` or `"analysis"` (memory-cloud v0.138.0+, #2219; see
   * {@link SleepReportSource}); absent on older servers. Typed `string`
   * for forward compatibility.
   */
  source?: string | null;
  /**
   * The phases of the run its budget limited, in run order, each mapped to
   * `"skipped"` (not run, the budget was used up at entry) or `"cut"`
   * (stopped with work left) (memory-cloud v0.186.0+, memory-cloud#3019);
   * `{}` when none was. The server derives it when the report is read, so
   * a report written before v0.186.0 carries it too. Values are typed
   * `string`, so a newer one passes. Absent from an older server, and then
   * left out of the CLI's model dump, so its reply prints as before.
   */
  budget_limited_phases?: Record<string, string> | null;
}

/**
 * One audit log entry from a Sleep Maintenance run.
 *
 * `action_type` and `phase` are free-form strings — the server may add new
 * types over time. Known `action_type` values include `create_edge`,
 * `merge`, `update_importance`, `promote`, `archive`, `flag`,
 * `index_related` (memory-cloud v0.153.0+, #2728: an entry of the opt-in
 * Sleep related index, undone by `rollbackSleepRun`), `apply_supersede`
 * (v0.188.0+) and, from the experimental Sleep jobs of v0.213.0
 * (memory-cloud#3245), `lane_pick`, `lane_evict` and `lane_ask` (`phase`
 * `lane_select`) and `bundle_write` and `bundle_drop` (`phase`
 * `topic_bundle`). A rollback leaves `lane_evict` and `bundle_drop` in place.
 * `details` is a generic object whose shape depends on `action_type`.
 *
 * An action too large for its page (memory-cloud v0.82.0+, #1743) comes
 * without `details`: `details_omitted` is `true` and `details_total_chars`
 * gives the size it would have had.
 */
export interface SleepAction {
  id: string;
  phase: string;
  action_type: string;
  memory_id?: string | null;
  target_id?: string | null;
  details?: Record<string, unknown> | null;
  /** ISO 8601 datetime string. */
  created_at?: string | null;
  /** `details` was left out of this page (server v0.82.0+). @default false */
  details_omitted?: boolean;
  /** The size `details` would have had, set with `details_omitted` (server v0.82.0+). */
  details_total_chars?: number | null;
}

/**
 * `SleepReportDetail.withheld` (memory-cloud v0.213.0+, memory-cloud#3245):
 * the server left the lane picker's part of the run out of this report. A
 * field the server left out, or one that cannot be read, is `null`. Keys a
 * newer server adds pass through.
 */
export interface SleepReportWithheld {
  /**
   * How many `lane_select` actions are missing from `actions` and
   * `action_count`. Can be `0`: then only the phase's block in
   * `importance_result` was left out.
   */
  lane_select_actions: number | null;
  /** `"own_credential_required"`. A plain string, so a newer value passes. */
  reason: string | null;
  help: string | null;
  [key: string]: unknown;
}

/**
 * Full Sleep Maintenance report with audit log, returned by `get_sleep_report`.
 *
 * Extends `SleepReport` with per-phase result blobs and the per-action
 * audit log. Fields ending in `_result` are server-side phase outputs kept
 * as raw objects because their shape evolves with the maintenance pipeline.
 *
 * Since memory-cloud v0.82.0 (#1743) `actions` is one page of the run's
 * actions in id order: `action_count` is the run's total (less the actions
 * {@link SleepReportDetail.withheld} counts, when that is present),
 * `actions_has_more` says more actions follow, and `actions_next_cursor`
 * is the `actionsCursor` for the next page (`null` on the last page).
 * Older servers send every action and neither paging field. `note`
 * (v0.140.0+, #2547) is set on an analysis report (`source: "analysis"`):
 * Memory Analysis spend with no Sleep actions, so there is nothing to roll
 * back.
 */
export interface SleepReportDetail extends SleepReport {
  memories_flagged: number;
  embedding_calls_made: number;
  error_message?: string | null;
  edge_discovery_result?: Record<string, unknown> | null;
  dedup_result?: Record<string, unknown> | null;
  importance_result?: Record<string, unknown> | null;
  consolidation_result?: Record<string, unknown> | null;
  reindex_result?: Record<string, unknown> | null;
  /** Server v0.45.0+. */
  merge_retention_result?: Record<string, unknown> | null;
  actions?: SleepAction[];
  action_count: number;
  /** More actions follow this page (server v0.82.0+). @default false */
  actions_has_more?: boolean;
  /** The `actionsCursor` for the next page; `null` on the last one (server v0.82.0+). */
  actions_next_cursor?: string | null;
  /** Set on an analysis report (server v0.140.0+). */
  note?: string | null;
  /**
   * Present when the server left the lane picker's actions and result block
   * out (memory-cloud v0.213.0+, memory-cloud#3245): they are shown only
   * with the person's own credential, not an agent-bound, delegated or
   * connector key. `rollbackSleepRun` refuses the run on that credential
   * when `lane_select_actions` is above 0. Absent when nothing was left out
   * and on an older server. Read fail-open: a value that is not an object is
   * `null`, never a failed call.
   */
  withheld?: SleepReportWithheld | null;
}

/**
 * Per-category counts of actions reversed by `rollback_sleep_run`.
 *
 * A clean rollback returns it in {@link RollbackResult}; a partial one
 * carries it on {@link KaguraPartialRollbackError.summary}.
 */
export interface RollbackSummary {
  /** @default 0 */
  edges_deleted?: number;
  /** @default 0 */
  merges_reversed?: number;
  /**
   * Merges left in place because a later write changed or removed the
   * edge (server v0.61.0+). Each is also listed in `errors`, so a
   * rollback is complete only when this is 0.
   *
   * @default 0
   */
  merges_unreversible?: number;
  /** @default 0 */
  importance_restored?: number;
  /** @default 0 */
  promotions_reversed?: number;
  /**
   * Actions left standing by design — the memory was pinned, forgotten,
   * or removed since the run. Not errors.
   *
   * @default 0
   */
  importance_kept?: number;
  /** See `importance_kept`. @default 0 */
  promotions_kept?: number;
  /** @default 0 */
  archives_restored?: number;
  /**
   * Restored memories whose content chunks could not be written during
   * the rollback and were queued for the embedding sweep to rebuild
   * (server v0.112.0+, #2061). The restore itself went through, so these
   * are not errors.
   *
   * @default 0
   */
  chunks_requeued?: number;
  /**
   * Restored memories whose vector was queued for a rebuild (server
   * v0.112.0+, #2065). Not errors either.
   *
   * @default 0
   */
  points_requeued?: number;
  /**
   * `index_related` actions of the opt-in Sleep related index
   * (`SLEEP_RELATED_INDEX_ENABLED` on the server) that the rollback undid
   * (server v0.153.0+, memory-cloud#2728). Unlike the counters above, the
   * server sends this key only when at least one was undone: on
   * `rollbackSleepRun`'s result and on `KaguraPartialRollbackError.summary`,
   * which are the reply as it arrived, it is usually `undefined`, so read it
   * as `related_indexes_reverted ?? 0`. The model `kagura-memory sleep
   * rollback` prints reads an absent key as 0.
   */
  related_indexes_reverted?: number;
  /**
   * `apply_supersede` actions undone (memory-cloud v0.188.0+,
   * memory-cloud#3020): a link Sleep wrote from a verified supersede
   * suggestion (the deployment switch `sleep_supersede_apply_enabled`, off
   * by default) removed, or the edge it retyped put back. The server sends
   * this key and the two below only for a run with such actions, so read
   * each as `?? 0`; `kagura-memory sleep rollback` prints them only when
   * sent, so an older server's summary prints as before.
   */
  supersede_links_reversed?: number;
  /**
   * `apply_supersede` links left standing: changed since by a person or
   * another writer, or deleted with a later merge's loser (memory-cloud
   * v0.188.0+). Not errors. Sent only when used, as
   * `supersede_links_reversed`.
   */
  supersede_links_kept?: number;
  /**
   * Supersede suggestions put back on their memory after the link was
   * removed (memory-cloud v0.188.0+). Sent only when used, as
   * `supersede_links_reversed`.
   */
  supersede_candidates_restored?: number;
  /**
   * `lane_pick` actions undone (memory-cloud v0.213.0+, memory-cloud#3245,
   * experimental): the memory has the type it had before Sleep's lane
   * picker made it a `fact`. The server sends this key and the seven below
   * only when used, so read each as `?? 0`; `kagura-memory sleep rollback`
   * prints them only when sent.
   */
  lane_picks_reversed?: number;
  /** Picks left standing: changed, answered or taken back since (v0.213.0+). Not errors. */
  lane_picks_kept?: number;
  /** `lane_evict` actions, which a rollback always leaves in place (v0.213.0+). Not errors. */
  lane_evictions_kept?: number;
  /** Open questions the run asked, withdrawn (v0.213.0+). */
  lane_questions_withdrawn?: number;
  /** Questions that had expired or were withdrawn before the rollback (v0.213.0+). Not errors. */
  lane_questions_kept?: number;
  /** Answered questions: the person's answer, and the type a yes gave, stand (v0.213.0+). Not errors. */
  lane_answers_kept?: number;
  /** Topic bundles the run wrote, deleted, or the members it added, removed (v0.213.0+). */
  bundles_reverted?: number;
  /** Topic bundles left standing: written again by a later run, or gone (v0.213.0+). Not errors. */
  bundles_kept?: number;
  /** One entry per action that could not be reversed. */
  errors?: string[];
}

/** Result of `rollback_sleep_run` on a successful (no-error) run. */
export interface RollbackResult {
  report_id: string;
  status: SleepRunStatus;
  rollback_summary: RollbackSummary;
}

// ---------------------------------------------------------------------------
// Edge model
// ---------------------------------------------------------------------------

/**
 * A neural memory edge between two memories.
 *
 * Represents a directed link from `source_id` to `target_id` with a
 * semantic `edge_type` and a `weight`/`confidence` pair. The relation
 * (`edge_type`) and who asserted it (`origin`) are separate axes: a
 * `related_to` edge is `declared` when a user created it and `semantic`
 * when Sleep Maintenance found it.
 *
 * Note: `edge_type` is intentionally typed as `string` (not a literal
 * union) because the server's `VALID_EDGE_TYPES` set grows over time. As
 * of server v0.75.0 it has 8 values: `neural_association`, `related_to`,
 * `depends_on`, `learned_from`, `continues_from`, `references_file`,
 * `supersedes` and `contradicts`. The server is the authority on
 * validation.
 */
export interface Edge {
  source_id: string;
  target_id: string;
  edge_type: string;
  /** Range 0.0-3.0. */
  weight: number;
  /** Range 0.0-1.0. */
  confidence: number;
  /**
   * Where the edge came from (server v0.52.0+): `hebbian` (runtime
   * co-activation; the only origin that decays), `semantic` (Sleep
   * Maintenance edge discovery) or `declared` (asserted explicitly — by
   * `create_edge`, `remember`'s `supersedes`, or a connector). Typed
   * `string` for forward compatibility.
   */
  origin?: string;
  /** ISO 8601 datetime string. */
  created_at?: string | null;
  /** ISO 8601 datetime string. */
  last_updated?: string | null;
}

// ---------------------------------------------------------------------------
// Geospatial memories — the WHERE axis (server origin memory-cloud #1331)
// ---------------------------------------------------------------------------

/**
 * A geographic point attached to a memory under `details.location`.
 *
 * This is what makes a memory reachable from `recallNearby()`. Any memory
 * type can carry one; the server validates the shape.
 *
 * `lat`/`lon` are typed `number` deliberately: argument coercion does not
 * recurse into `details`, so string-typed numerics (`"35.68"`) are rejected
 * server-side with HTTP 422 rather than silently parsed.
 *
 * Caveat: `updateMemory()` / PATCH replace `details` wholesale. Resend
 * `location` when updating details, or the memory silently drops off the
 * spatial axis.
 */
export interface MemoryLocation {
  /** Latitude in decimal degrees (-90..90). */
  lat: number;
  /** Longitude in decimal degrees (-180..180). */
  lon: number;
  /** Short human label, e.g. a place name. */
  label?: string;
  /** Free-form descriptive text about the place. */
  text?: string;
}

/**
 * One entry in a `recall_nearby` result list, ordered nearest first.
 *
 * Since memory-cloud v0.82.0 (#1743) an item carries `location` — the
 * memory's `details.location` — and no `details`. With
 * `recallNearby({ includeDetails: true })` it carries the full `details`
 * object instead (`details.location` is inside it), held to the reply
 * budget (about 20,000 characters): from the last item backwards, an item
 * that does not fit carries `details_omitted: true` and
 * `details_total_chars` in place of `details` — read it with `reference()`.
 * An older server always sends `details` and no `location`.
 */
export interface NearbyMemory {
  memory_id: string;
  summary: string;
  type: string;
  /** The memory's `details.location` (server v0.82.0+, without `includeDetails`). */
  location?: MemoryLocation | null;
  /** The whole details object: with `includeDetails`, or from a server before v0.82.0. */
  details?: Record<string, unknown> | null;
  /** `true` when `details` did not fit the reply budget (with `includeDetails`). */
  details_omitted?: boolean;
  /** The size of the omitted `details`, in characters of JSON. */
  details_total_chars?: number;
  /** Great-circle distance from the query point, in meters. */
  distance_m: number;
}

/** Response from `recall_nearby`: memories near a point, nearest first. */
export interface RecallNearbyResponse {
  status: string;
  results: NearbyMemory[];
  context_id: string;
  context_name: string;
  context_display_name?: string | null;
  context_is_private?: boolean;
  context_is_locked?: boolean;
}

// ---------------------------------------------------------------------------
// Recall results (memory-cloud v0.82.0 / v0.108.0 / v0.114.0, SDK issue #82)
// ---------------------------------------------------------------------------

/**
 * Valid `recall` `verbosity` values (memory-cloud v0.108.0+, #2002;
 * request side only).
 *
 * `"compact"` is the server default: a 160-character `summary` head and no
 * `tags`, `context_summary` or `scope`. `"full"` adds those, `version`
 * (v0.113.0+) and the uncut `summary`. `"minimal"` (memory-cloud v0.202.0+,
 * memory-cloud#3155; opt-in only, never a deployment default) is compact
 * without `score`, `importance`, `created_at` and `updated_at` on a row,
 * with `confidence` as its `level` only and no `context_*`, `related_tags`
 * or `hint` on the reply; a server before v0.202.0 refuses it.
 */
export type RecallVerbosity = "compact" | "minimal" | "full";

/**
 * Valid `recall` `order` values (memory-cloud v0.182.0+, #3004; request
 * side). `"relevance"` is the server default and the reply as before;
 * `"date"` returns the same results oldest first, each row with `date` and
 * `date_source`, and `order: "date"` on the reply.
 */
export type RecallOrder = "relevance" | "date";

/**
 * `date_source` of a `recall({ order: "date" })` row (memory-cloud
 * v0.182.0+, #3004): where its `date` came from — the event's own day
 * (`event_start`), else the day the fact was stated (`observed_at`), else
 * the day it was stored (`created_at`).
 */
export type RecallDateSource = "event" | "observed" | "created";

/**
 * `recall`'s relevance verdict, the reply's first key: read `level` before
 * the hits. `"none"` / `"low"` mean probably not stored here; `"high"` /
 * `"moderate"` that the hits are worth reading — the content is still the
 * source of truth.
 */
export interface RecallConfidence {
  /** `"high"`, `"moderate"`, `"low"` or `"none"`; the only key on `verbosity: "minimal"` (v0.202.0+). */
  level: string;
  top_score?: number | null;
  prominence?: number | null;
  relative_margin?: number | null;
  /** Absent on `verbosity: "minimal"` (v0.202.0+). */
  result_count?: number;
  /** Absent on `verbosity: "minimal"` (v0.202.0+). */
  rationale?: string;
}

/**
 * A near-duplicate this memory may supersede — a suggestion, never an edge.
 * Accept it with `updateMemory({ memoryId, acceptSupersedeCandidate: true })`
 * (memory-cloud v0.126.0+) or by creating a `"supersedes"` edge; reject it
 * with `updateMemory({ memoryId, dismissSupersedeCandidate: true })`.
 *
 * Since memory-cloud v0.109.0 (#2016) `detected_at` is absent rather than
 * `null` when it has no value, and `verified` is a key only when `true`:
 * the deployment's judge (`SUPERSEDE_VERIFY_MODE=llm`) confirmed that this
 * memory replaces the candidate. Since v0.137.0 (#2256) an older memory
 * never takes a newer one as its candidate. `acceptance` says whether the
 * accept would go through: on `reference` since v0.137.0 (#2427), on
 * every `recall` row since v0.142.0 (#2508). From v0.207.0 (#3210)
 * `target_superseded_by` or `already_current` says that the candidate is
 * already replaced. Keys a newer server adds pass through.
 */
export interface SupersedeCandidate {
  memory_id: string;
  summary: string;
  similarity: number;
  /** ISO 8601. Absent when unset (v0.109.0+); older servers send `null`. */
  detected_at?: string | null;
  /** `true` when judge-verified (v0.109.0+); absent otherwise. */
  verified?: boolean;
  /**
   * The memory that already replaced the candidate, when the caller may see
   * it (memory-cloud v0.207.0+, #3210): accepting would make this memory a
   * second current version, so the accept is refused (`target_superseded`).
   * Compare the two, then link them with `createEdge` or dismiss the
   * suggestion. Absent otherwise. The row is compared by date with the
   * memory this names, not with the candidate; it can be the older or the
   * newer of the two (memory-cloud v0.211.0 guide, #3234).
   */
  target_superseded_by?: string;
  /**
   * `true` when this memory already heads the chain that replaced the
   * candidate (v0.207.0+, #3210): it is the current version, so the
   * suggestion can be ignored or dismissed; the accept is still refused.
   * Absent otherwise.
   */
  already_current?: boolean;
  /**
   * Whether the caller may accept this candidate (`reference` v0.137.0+,
   * `recall` rows v0.142.0+). Absent on an older server, on a share-key
   * read and where the server could not evaluate it — the accept call
   * still decides then.
   */
  acceptance?: SupersedeAcceptance;
  [key: string]: unknown;
}

/**
 * `supersede_candidate.acceptance` (memory-cloud v0.137.0+, #2427): whether
 * `updateMemory({ memoryId, acceptSupersedeCandidate: true })` would go
 * through, from the rule the accept enforces. The accept still checks on
 * its own.
 *
 * `reason` is set only when `allowed` is `false`, the first that applies
 * in this order:
 *
 * - `"not_writable"`: no write access to the context (an agent binding
 *   that does not grant the write included). From v0.142.0 (#2614) also a
 *   memory carrying `details.tool_trigger` when the caller is below
 *   context editor or not on a user credential — the guardrail gate the
 *   accept runs first.
 * - `"not_owner"`: one or both memories are not the caller's own (in a
 *   private context a linked account's count).
 * - `"newer_candidate"`: the candidate was written after the memory
 *   carrying it; dismiss it instead.
 * - `"edge_exists"` (v0.138.0+, #2518): a different declared edge already
 *   links the pair — the accept would throw `KaguraError` `code`
 *   `"edge_exists"`. From v0.142.0 (#2614) only the edge kept by the
 *   carrier's author, the account the accept writes under, counts.
 *
 * Plain `string`, so a reason a newer server adds still reads.
 */
export interface SupersedeAcceptance {
  allowed: boolean;
  reason?: string;
}

/**
 * What the recall LLM selector did to the page (memory-cloud v0.115.0+,
 * #2144) — only on a context with `llm_selector_enabled`.
 *
 * `applied: true` carries `model`, `kept` / `dropped` (rows left and
 * removed) and `dropped_memory_ids` (at most 20, page order);
 * `applied: false` carries only `reason` (`timeout`, `provider_error`,
 * `invalid_answer`, `daily_cap`, `too_large`, `no_provider`,
 * `counter_unavailable`, `inactive`), and the page is the unselected one.
 *
 * @deprecated No effect from memory-cloud 0.191.0 (memory-cloud#3077): the
 * selector no longer runs and a recall reply never carries `selector`. An
 * older server's reply still reads.
 */
export interface RecallSelector {
  applied: boolean;
  model?: string;
  kept?: number;
  dropped?: number;
  dropped_memory_ids?: string[];
  reason?: string;
}

/**
 * One `recall` hit. Which keys it has depends on `verbosity` (memory-cloud
 * v0.108.0+, #2002). A key that does not apply is left out: `context_summary`
 * and the annotations since v0.73.0, an empty `tags` since v0.93.0. Older
 * servers send `null` / `[]` for them, so test them for truthiness, not for
 * `undefined`. `updated_at` is `null` on a memory never edited.
 *
 * - **compact** (the server default): `memory_id`, the first 160
 *   characters of `summary` (`summary_cut: true` when it was shortened),
 *   `type`, `importance`, `score`, `created_at` and `updated_at`.
 * - **full** (`verbosity: "full"`, and every server before v0.108.0): the
 *   uncut `summary` plus `context_summary`, `scope`, `tags` and `version`
 *   (v0.113.0+).
 * - **minimal** (`verbosity: "minimal"`, v0.202.0+, memory-cloud#3155):
 *   compact without `importance`, `score`, `created_at` and `updated_at`,
 *   which is why those are optional here.
 * - All: `content` on the top `full` rows (v0.114.0+, up to 1,500
 *   characters; `content_truncated` / `content_next_offset` when cut,
 *   `spans` when the LLM selector cut it to passages, v0.115.0 to
 *   v0.190.x),
 *   `observed_at` (v0.127.0+), `origin` (v0.214.0+), `measurement_count`
 *   (v0.230.0+), `superseded_by`,
 *   `contradicts`, `supersede_candidate` and `folded` (v0.114.0+).
 * - `order: "date"` only (v0.182.0+, #3004): `date` and `date_source`,
 *   right after `memory_id`.
 */
export interface RecallResult {
  memory_id: string;
  /**
   * The row's day, `YYYY-MM-DD` in UTC — under `order: "date"` only
   * (v0.182.0+, #3004); absent otherwise.
   */
  date?: string;
  /**
   * Where `date` came from (`"event"`, `"observed"` or `"created"`) — under
   * `order: "date"` only (v0.182.0+); absent otherwise. A value a newer
   * server adds passes through as sent.
   */
  date_source?: RecallDateSource;
  /** The uncut summary on `verbosity: "full"`, else at most 160 characters. */
  summary: string;
  /** `true` when `summary` is a cut head (compact only). */
  summary_cut?: boolean;
  /** Up to 1,500 characters of content, on the top `full` rows (v0.114.0+). */
  content?: string;
  /** `true` when `content` was cut at 1,500 characters. */
  content_truncated?: boolean;
  /**
   * Where the rest of the content starts — the server `reference` tool's
   * `content_offset`. `reference()` reads the whole memory.
   */
  content_next_offset?: number;
  /**
   * Verbatim passages the LLM selector kept (v0.115.0+, #2144): character
   * offsets into the stored content, `end` exclusive.
   *
   * @deprecated No effect from memory-cloud 0.191.0 (memory-cloud#3077): the
   * selector no longer runs and no row carries `spans`. An older server's
   * reply still reads.
   */
  spans?: Array<{ start: number; end: number }>;
  type: string;
  /** Absent on `verbosity: "minimal"` (v0.202.0+). */
  importance?: number;
  /** Absent on `verbosity: "minimal"` (v0.202.0+). */
  score?: number | null;
  /** `verbosity: "full"` only. */
  context_summary?: string | null;
  /** `verbosity: "full"` only. */
  scope?: string;
  /**
   * ISO 8601, on compact and full rows: compact rows carry it from v0.108.0
   * (the server CHANGELOG lists it as full-only there; its code and tests do
   * not). Absent on `verbosity: "minimal"` (v0.202.0+).
   */
  created_at?: string;
  /** ISO 8601; `null` on a memory never edited. Absent on `verbosity: "minimal"`. */
  updated_at?: string | null;
  /** When the fact held, a date or a UTC datetime (v0.127.0+, #2330). */
  observed_at?: string;
  /**
   * Who wrote the memory and by which path, when it is not the caller's own
   * manual write (memory-cloud v0.214.0+, memory-cloud#3288), on every
   * `verbosity` and on {@link RecallResponse.user_facts} rows. Known values,
   * the first that applies:
   *
   * - `"connector"`: a connector stored or last edited it, or the resource
   *   indexer stored it (outside text);
   * - `"turns"`: a stored conversation turn;
   * - `"agent"`: a part of its text was last written through an agent
   *   credential;
   * - `"member"`: another member last wrote a part of its text;
   * - `"unknown"`: the server cannot tell who wrote it, so do not read it as
   *   the caller's own;
   * - `"sleep"`: the caller's own text, but Sleep merged a duplicate into it
   *   or changed its type since.
   *
   * Absent (never `null`) means the caller's own manual write (a linked
   * account's counts as theirs) **or a server before v0.214.0**, which sends
   * it on no row. A memory a connector wrote before v0.214.0 may carry none.
   * It names no user, and is something to weigh a row by, not a verdict on
   * the text. Typed `string`, so a newer value passes. The REST memory
   * routes do not send it. Not {@link Edge.origin}, which is about edges.
   */
  origin?: string;
  /**
   * How many measurements are stored with the memory, through `remember`'s
   * `observations` (memory-cloud v0.230.0+, memory-cloud#3372), on every
   * `verbosity` and on {@link RecallResponse.user_facts} rows. A positive
   * integer: the key is absent, never `0` or `null`, when there are none,
   * when the server could not read the counts, and on an older server.
   * Wherever the caller can open the memory's context it equals the
   * `listMeasurements` rows that name this `memory_id`. Also on
   * {@link ReferenceMemory}, {@link ListedMemory} and (v0.231.0+)
   * {@link MemoryListItem}; not on the rows of `recallNearby`,
   * `recallUpcoming`, `loadPinned`, `explore`, `bootstrap` or
   * `getAgentBootstrap`.
   */
  measurement_count?: number;
  /** The memory's version, `verbosity: "full"` only (v0.113.0+). */
  version?: number;
  /** `verbosity: "full"` only; absent when the memory has none. */
  tags?: string[];
  /** Set only under `includeSuperseded: true`. */
  superseded_by?: string | null;
  contradicts?: string[] | null;
  supersede_candidate?: SupersedeCandidate | null;
  /**
   * Judge-verified older versions of the same fact, folded under this, the
   * newest, row (v0.114.0+, #2123). `includeSuperseded: true` turns
   * folding off. Folding writes no link: a folded version is not
   * superseded, and a recall that does not match this row returns it as a
   * row of its own. Accepting this row's `supersede_candidate` retires the
   * version it names; a `supersedes` edge from this row retires any one
   * (memory-cloud v0.211.0 guide, #3234).
   */
  folded?: { count: number; memory_ids: string[] };
  /**
   * Other memories that also read as current for a fact this one replaced
   * (memory-cloud v0.208.0+, #3217), placed right after `summary`; absent on
   * every row that is not marked. Nothing is changed automatically.
   */
  also_current?: RecallAlsoCurrent;
  [key: string]: unknown;
}

/**
 * `RecallResult.also_current` (memory-cloud v0.208.0+, #3217): the other
 * memories that head a chain of superseders from a memory this row also
 * replaces, so one fact has two current versions. Only memories the caller
 * may see are named, at most five, newest first.
 *
 * `dates` (v0.209.0+, #3228) gives each one's date in the same order — its
 * `observed_at` as stored, else its `created_at` (UTC) — and `own_date` this
 * row's, read the same way (absent when unset): the later one holds now.
 * `hint` names the next step: a `supersedes` edge from the version kept to
 * the stale one (`createEdge`, undone by `deleteEdge`), or, when both are
 * right, a `related_to` edge between them, which ends the mark. Keys a
 * newer server adds pass through.
 *
 * An id the row already names in `supersede_candidate`,
 * `target_superseded_by`, `contradicts` or `folded` is not repeated here,
 * so a row without `also_current` can still have another current version:
 * read those fields too (memory-cloud v0.211.0 guide, #3234).
 */
export interface RecallAlsoCurrent {
  memory_ids: string[];
  /** Per id, in the same order (v0.209.0+); absent on v0.208.0. */
  dates?: string[] | null;
  /** This row's date (v0.209.0+); absent when unset. */
  own_date?: string;
  hint: string;
  [key: string]: unknown;
}

/**
 * `RecallResponse.hybrid_weights` (memory-cloud v0.200.0+,
 * memory-cloud#3149): the weights a recall with `semanticWeight` /
 * `bm25Weight` fused its semantic and keyword halves with, for that call
 * only.
 */
export interface RecallHybridWeights {
  semantic_weight: number;
  bm25_weight: number;
  /** `"weighted"`, whatever fusion the context's search config sets. Typed `string`, so a newer value passes. */
  fusion: string;
  [key: string]: unknown;
}

/** One member memory of a {@link TopicBundle}. */
export interface TopicBundleItem {
  memory_id: string;
  /** Its day, `YYYY-MM-DD`: the event's, else the observed, else the created one. */
  date: string;
  type: string;
  /** The first 200 characters of its current summary. */
  summary: string;
  /** The memory that supersedes it; absent when none. */
  superseded_by?: string;
  /** `true` when it is also in `results`; absent otherwise. */
  on_page?: boolean;
  [key: string]: unknown;
}

/**
 * One entry of `RecallResponse.topic_bundles` (memory-cloud v0.213.0+,
 * memory-cloud#3245, **experimental**: the shape may change): memories on
 * one topic that Sleep listed together, oldest first. Derived from the
 * memories it names, not a memory itself: `bundle_id` is no memory id.
 */
export interface TopicBundle {
  bundle_id: string;
  /** `"topic_bundle"`. */
  type: string;
  /** `true`: built by Sleep from the listed memories. */
  derived: boolean;
  /** Known values: `"timeline"`, `"qa"`. */
  form: string;
  /** When Sleep last wrote it (UTC). */
  built_at?: string | null;
  items: TopicBundleItem[];
  /** Members in the bundle, shown or not. */
  total_items: number;
  /** `true` when the oldest items were left out; absent otherwise. */
  truncated?: boolean;
  [key: string]: unknown;
}

/**
 * Response from `recall`. Optional keys are absent when they do not apply.
 *
 * Over `maxChars` the server takes `content` off the lowest-ranked rows
 * first (after the `user_facts` and `topic_bundles` steps below; `full_applied` then counts the rows that kept it), then
 * `context_summary` off every row (`context_summary_omitted: true`), then
 * drops the lowest-ranked rows (`truncated: true`; `count` is the rows
 * returned). From v0.202.0, when not one row fits, `related_tags`, `hint`,
 * `explore_hints` and `user_facts` leave first; the top row is always kept.
 *
 * Before all of that, while `user_facts` takes more than a quarter of
 * `maxChars`, its rows past the second (a context with a row cap,
 * v0.212.0+) lose their content, then are dropped, from the last up
 * (`user_facts_truncated: true`); then `topic_bundles` (v0.213.0+) is
 * left out whole when the reply does not fit with it.
 *
 * On `verbosity: "minimal"` (v0.202.0+, memory-cloud#3155) the reply has
 * no `context_*` fields, `related_tags` or `hint`, `confidence` carries
 * `level` only, and `user_facts` rows come without content.
 */
export interface RecallResponse {
  confidence?: RecallConfidence;
  status: string;
  results: RecallResult[];
  count: number;
  /**
   * `"date"` when the rows are oldest first (`order: "date"`, v0.182.0+,
   * #3004); absent otherwise.
   */
  order?: "date";
  /**
   * The context's user facts lane (memory-cloud v0.184.0+, #3014): a few
   * memories about the user that matter for an answer but rank low for
   * the question, at most two unless the context sets a row cap of up to 20
   * ({@link SearchConfig.user_facts_lane_rows}, v0.212.0+). They are rows typed `fact` (whoever wrote them) and,
   * where the deployment marks memories about the user (memory-cloud
   * v0.189.0+), the caller's own rows of any `type` (written by the caller
   * or an account linked to it; another member's marked `note` never
   * appears here), so do not assume `type === "fact"`. In the
   * {@link RecallResult} shape (with their dates; `content` under the rule
   * `full` sets for `results`, though the server drops it from these rows too when the
   * reply would not otherwise fit `maxChars`, which `full_applied` does not
   * report). Never also in
   * `results`, and not counted in `count`. Present — possibly empty — when
   * the lane ran; absent (never `null`) when it did not: the context's
   * `user_facts_lane` is off, the call filters by `type`, uses
   * `order: "date"` or `contextIds`, the reply is `degraded`, the lane
   * failed, or the server predates it.
   */
  user_facts?: RecallResult[];
  /**
   * `true` when `maxChars` dropped `user_facts` rows past the second
   * (memory-cloud v0.212.0+, memory-cloud#3245); absent otherwise. Not set
   * when the context's own character cap shortened the lane.
   */
  user_facts_truncated?: boolean;
  /**
   * A topic bundle Sleep built that holds a returned row (memory-cloud
   * v0.213.0+, memory-cloud#3245, **experimental**), at most one today.
   * Only while the context's topic bundle job is on, for the person's own
   * credential, on a single-context recall (no `contextIds`) in relevance
   * order without filters that is not `degraded`, and never on
   * `verbosity: "minimal"`; absent otherwise.
   */
  topic_bundles?: TopicBundle[];
  /**
   * The LLM selector's report (v0.115.0+).
   *
   * @deprecated No effect from memory-cloud 0.191.0 (memory-cloud#3077): the
   * selector no longer runs and a reply never carries it. An older server's
   * reply still reads.
   */
  selector?: RecallSelector;
  /** Rows that kept their content after `maxChars` took some (v0.114.0+). */
  full_applied?: number;
  /** `true` when `maxChars` took `context_summary` off every row (v0.82.0+). */
  context_summary_omitted?: boolean;
  /** `true` when `maxChars` dropped rows (v0.82.0+). */
  truncated?: boolean;
  /** Omitted when empty since v0.93.0. */
  related_tags?: Array<Pick<TagInfo, "tag" | "count">>;
  /**
   * Seeds for `explore()`, with `includeExploreHints`. Since v0.135.0
   * (#2470) only on an MCP URL that lists `explore`.
   */
  explore_hints?: Array<{ memory_id: string; reason: string }>;
  /**
   * In place of `explore_hints` on a URL that does not list `explore`
   * (v0.135.0+): a sentence naming the opt-in.
   */
  explore_hints_omitted?: string;
  /** Stored tags close to each requested one, when a tag filter matched nothing (v0.65.0+). */
  tag_suggestions?: Record<string, string[]>;
  /** `true` when the semantic half was unavailable and the results are keyword-only (v0.66.0+). */
  degraded?: boolean;
  degraded_reason?: string | null;
  /**
   * The per-request weights the search fused with (memory-cloud v0.200.0+,
   * memory-cloud#3149): present only when the call passed
   * `semanticWeight` / `bm25Weight`, absent otherwise and on an older
   * server. Still present beside `degraded: true` when the semantic half
   * failed and the rows are keyword-only.
   */
  hybrid_weights?: RecallHybridWeights;
  context_id?: string | null;
  context_name?: string | null;
  context_display_name?: string | null;
  context_is_private?: boolean | null;
  context_is_locked?: boolean | null;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Memory writes and reference (memory-cloud v0.78.0–v0.140.0, SDK issue #87)
// ---------------------------------------------------------------------------

/**
 * `remember`'s duplicate check (memory-cloud v0.93.0+, #1853): `"suggest"`
 * (the server default) writes and flags a near-duplicate later, `"check"`
 * writes nothing when one exists and answers `duplicate_candidate`, and
 * `"off"` writes and opts the memory out of supersede suggestions for good
 * (#2024).
 */
export type DedupeMode = "suggest" | "check" | "off";

/** The heavy fields `reference({ fields })` selects (memory-cloud v0.78.0+, #1685). */
export type ReferenceField = "content" | "details" | "context" | "links";

/**
 * The reply of a successful `remember` — or, with `dedupe: "check"`, of
 * one that found a near-duplicate and wrote nothing: then `status` is
 * `"duplicate_candidate"` and `candidate` names it, so check `status`
 * before reading `memory_id`.
 *
 * The reply as the server sent it, unchecked, as the Python SDK returns
 * its dict — so every key is typed optional: an empty tool result comes
 * back as `{}`. The server's optional keys are absent, never `null`, when
 * they do not apply. Keys a newer server adds pass through.
 */
export interface RememberResult {
  /** `"success"`, or `"duplicate_candidate"` with `dedupe: "check"`; memory-cloud always sends it. */
  status?: string;
  memory_id?: string;
  scope?: string;
  /** The memory's version, `updateMemory`'s `expectedVersion` (v0.113.0+, #2043). */
  version?: number;
  /** The session the write was recorded under (v0.113.0+, #2044). */
  session_id?: string;
  /** `true` when a summary over 500 characters was cut at a sentence end (v0.108.0+, #2003). */
  summary_truncated?: boolean;
  /** The cut summary's length before the cut; its full text heads `content`. */
  summary_original_length?: number;
  /**
   * `{scope, committed, promotes_via, consolidation_archive_min_age_days}`,
   * plus `detail` with `verbose: true` (v0.93.0+, #1851).
   */
  persistence?: Record<string, unknown>;
  /**
   * Advisory hints about a write that will recall poorly (v0.65.0+), each
   * `{code, hint, subject?, …}`. Codes are plain strings, so a newer one
   * passes. memory-cloud v0.193.0 – v0.194.x (#3091) send
   * `store_turns_off`, listed first, for a memory of type `conversation`
   * stored as an ordinary memory in a context that does not store turns;
   * from v0.195.0 (#3104) such a write is refused instead
   * (`KaguraStoreTurnsOffError`) and the lint code is gone. Newer codes:
   * `supersede_sibling` (v0.207.0+, #3210: with `supersedes`, up to five
   * memories that still read as current for the replaced fact, each with
   * the call that resolves it; nothing is replaced automatically),
   * `observed_at_no_offset` (v0.208.0+, #3218: a time without an offset
   * was read as UTC), `supersedes_shorter` (v0.208.0+: the replacement is
   * under half the length of a long memory; was everything that still
   * holds restated?), `event_unresolved` (v0.209.0+, #3229: a
   * `details.event_phrase` that did not resolve, and what to send) and
   * `content_long` (v0.218.0+, #3306: `content` is longer than the 2,000
   * characters keyword search indexes; it is stored whole). From
   * v0.208.0 (#3213) `details.event_phrase` resolves Japanese phrases too
   * (`きのう`, `先週の土曜日`, `来週末`), counted from `observed_at` sent as
   * a date alone; for another phrase send `event_start` / `event_end`.
   */
  lint?: Array<Record<string, unknown>>;
  /**
   * With `dedupe: "check"`: the near-duplicate, `{memory_id, summary,
   * similarity, supersedable?}`; nothing was written.
   */
  candidate?: Record<string, unknown>;
  /**
   * The ids of the `observations` stored with the memory, in the order
   * given (memory-cloud v0.225.0+, memory-cloud#3345); only on a write that
   * carried some. On a repeat they are the ids the first call created, some
   * of which measurement retention may have deleted since.
   */
  measurement_ids?: string[];
  /**
   * `true` when this `idempotencyKey` had already stored the same request:
   * the ids are the first call's, and nothing was written or charged now
   * (memory-cloud v0.225.0+, memory-cloud#3345). `false` on a first write
   * from v0.226.0 (memory-cloud#3351); v0.225.0 sent the key only as `true`.
   * Absent on a write without observations. Test `replayed === true`, not
   * whether the key is there.
   */
  replayed?: boolean;
  /**
   * Plan dimensions at 80 % or more of their limit (memory-cloud v0.142.0+,
   * #2615); absent below 80 % (never `[]` or `null`), and shown at most
   * once an hour per workspace, dimension and level, so a missing key does
   * not mean the plan has room. Read fail-open, as
   * {@link BootstrapResponse.plan_headroom} is: an entry
   * {@link PlanHeadroomNotice} cannot read is dropped, and the key is left
   * out when none reads. The Python SDK returns this reply as an unchecked
   * dict, so for a malformed notice only it keeps what this drops.
   */
  plan_headroom?: PlanHeadroomNotice[];
  [key: string]: unknown;
}

/**
 * The reply of `updateMemory` as the server sent it, unchecked, as the
 * Python SDK returns its dict — so every key is typed optional: an empty
 * tool result comes back as `{}`. Keys a newer server adds pass through.
 *
 * Its `context_*` fields ({@link ContextEcho}): for an in-place edit
 * (`memoryId`) from memory-cloud v0.211.0 (#3237) they name the edited
 * memory's own context, which can differ from the `contextId` of the
 * call, since the memory is edited where it is; when that context's name
 * cannot be read after the edit committed, `context_id` is still that
 * context and `context_name`, `context_display_name`, `context_is_private`
 * and `context_is_locked` are `null`. An older server named the call's
 * context. An upsert (`externalId`) writes into the call's context and
 * names it.
 */
export interface UpdateMemoryResult extends ContextEcho {
  /** memory-cloud always sends it. */
  status?: string;
  memory_id?: string;
  /** `"updated"`, or for an `externalId` upsert `"created"` / `"replaced"`. */
  operation?: string;
  re_embedded?: boolean;
  scope?: string;
  /**
   * The version after the call — unchanged when it changed no versioned
   * field (v0.113.0+, #2043). Only a server before v0.82.0 answers a call
   * that carried a newer argument without it, having ignored that argument.
   */
  version?: number;
  /** The session the write was recorded under (v0.113.0+, #2044). */
  session_id?: string;
  /** The rejected candidate, when a `dismissSupersedeCandidate` applied (v0.65.0+). */
  supersede_candidate_dismissed?: string;
  /** The memory an `acceptSupersedeCandidate` shadowed (v0.126.0+, #2308). */
  superseded_memory_id?: string;
  persistence?: Record<string, unknown>;
  /** As on {@link RememberResult.lint} (`event_unresolved`, `observed_at_no_offset`, …). */
  lint?: Array<Record<string, unknown>>;
  /** As on {@link RememberResult.plan_headroom}: read fail-open (v0.142.0+, #2615). */
  plan_headroom?: PlanHeadroomNotice[];
  [key: string]: unknown;
}

/**
 * `result.memory` of `reference`.
 *
 * Since memory-cloud v0.78.0 (#1685) the reply is bounded (`maxChars`,
 * 20,000 characters by default). `content` that does not fit is sliced:
 * `content_truncated: true` and `content_next_offset`, the
 * `contentOffset` to read on from (with `contentOffset` the reply also
 * carries `content_offset` and `content_total_chars`). `details`,
 * `context` and the links come back whole or are left out with
 * `<field>_omitted: true` and `<field>_total_chars`; `details` and
 * `context` then page as their compact JSON text: `detailsOffset: 0` (or
 * `contextOffset`) returns `details_json` (`context_json`) with
 * `details_offset`, `details_total_chars`, `details_truncated` and
 * `details_next_offset` (`null` on the last page). A memory that fits
 * comes back whole, as before v0.78.0.
 *
 * With `version`, the memory as it stood then (v0.113.0+): `historical:
 * true`, `current_version` and, when the log could not rebuild some
 * fields, `unavailable_fields`; the links and `supersede_candidate`, which
 * describe the memory now, are left out.
 */
export interface ReferenceMemory {
  /** Always sent by memory-cloud; not checked, so typed optional. */
  memory_id?: string;
  summary?: string;
  context_summary?: string | null;
  content?: string;
  details?: Record<string, unknown> | null;
  type?: string;
  scope?: string;
  importance?: number;
  tags?: string[];
  context?: Record<string, unknown> | null;
  created_at?: string;
  updated_at?: string | null;
  /** When the fact held, a date or a UTC datetime; absent when unset (v0.127.0+, #2330). */
  observed_at?: string;
  /**
   * Who wrote the memory, when it is not the caller's own manual write
   * (memory-cloud v0.214.0+, memory-cloud#3288): the values, and what an
   * absent key means, are {@link RecallResult.origin}'s. With `version` it
   * is about that version.
   */
  origin?: string;
  /**
   * The verified client registration that created the memory (memory-cloud
   * v0.225.0+, memory-cloud#3346): an opaque reference (`msrc_` and 22
   * letters or digits), the same for every memory one registration (an OAuth
   * client, an API key, or the agent a key is bound to) created in this
   * workspace, or `"unknown"` when the server recorded none: a memory older
   * than the feature, or one written in the web app, with a resource token
   * or by a server job. Set at creation and kept through edits by anyone,
   * a restore, a context merge and a key rotation. It names no user and no
   * app (two installs of one app are two references) and grants nothing: it
   * is a value for the `source_ref` filters of `listMatching`,
   * `listMemories`, `listMeasurementMetrics` and `listMeasurements`. Absent
   * from an older server, and not on `recall` rows or `updateMemory`'s
   * reply. Not `source_type` / `source_uri`, which the writer declares.
   */
  source_ref?: string;
  /**
   * How many measurements are stored with the memory (memory-cloud
   * v0.230.0+, memory-cloud#3372): {@link RecallResult.measurement_count}.
   * Absent when there are none. It comes back whatever `fields` asks for,
   * counts in `maxChars`, and with `version` too, where it is still the
   * memory's count now: measurements belong to the memory, not to a version.
   */
  measurement_count?: number;
  /** `updateMemory`'s `expectedVersion` (v0.113.0+, #2043). */
  version?: number;
  supersede_candidate?: SupersedeCandidate | null;
  /** `true` when `content` is cut; read on from `content_next_offset`. */
  content_truncated?: boolean;
  content_offset?: number;
  content_total_chars?: number;
  /** The `contentOffset` of the next page; `null` on the last. */
  content_next_offset?: number | null;
  /** `true` when not even a slice of `content` fit. */
  content_omitted?: boolean;
  /** `true` when `details` was left out; page it from `details_next_offset`. */
  details_omitted?: boolean;
  /** A page of `details` as compact JSON text, with `detailsOffset`. */
  details_json?: string;
  details_offset?: number;
  details_total_chars?: number;
  details_truncated?: boolean;
  details_next_offset?: number | null;
  context_omitted?: boolean;
  /** A page of `context` as compact JSON text, with `contextOffset`. */
  context_json?: string;
  context_offset?: number;
  context_total_chars?: number;
  context_truncated?: boolean;
  context_next_offset?: number | null;
  /** `true` when the links did not fit; `listEdges` pages them. */
  links_omitted?: boolean;
  links_total_chars?: number;
  /** With `version`: an earlier version (v0.113.0+). */
  historical?: boolean;
  current_version?: number;
  unavailable_fields?: string[];
  [key: string]: unknown;
}

/**
 * The reply of `reference`, as the server sent it once `status` (a string)
 * and `memory` (an object) are checked. Keys a newer server adds pass
 * through.
 */
export interface ReferenceResponse {
  status: string;
  memory: ReferenceMemory;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Tag vocabulary (server v0.15.4+, SDK issue #620; server origin #614)
// ---------------------------------------------------------------------------

/**
 * A tag with its usage count and last-used timestamp.
 *
 * Mirrors the wire shape of the server's `RelatedTagItem` as emitted by
 * the `list_tags` MCP tool. `sample_summary` from the server-side model is
 * intentionally omitted: neither MCP `list_tags` nor MCP
 * `recall.related_tags` (server v0.73.0+, which sends only `tag` and
 * `count`) populates it; only the REST recall endpoint does.
 */
export interface TagInfo {
  tag: string;
  count: number;
  /** ISO 8601 datetime string. */
  last_used_at?: string | null;
}

/**
 * Response from `list_tags`: tag vocabulary for a context.
 *
 * `has_more` (memory-cloud v0.82.0+, #1743) is `true` when more tags
 * matched than this reply holds: the MCP tool returns at most 200 tags
 * whatever the `limit`. There is no cursor — narrow with `prefix` or
 * `minCount`. Absent (read it as `false`) on a `withTags` drill-down,
 * whose REST route returns up to `limit` tags and reports nothing, and on
 * older servers.
 */
export interface ListTagsResponse {
  context_id: string;
  context_name: string;
  tags?: TagInfo[];
  total: number;
  /** @default false */
  has_more?: boolean;
}

// ---------------------------------------------------------------------------
// File objects (server v0.15.1+)
// ---------------------------------------------------------------------------

/**
 * File metadata returned by upload / list / dedup operations.
 *
 * Mirrors the server's `FileObjectOut`. The `workspace_id` field name is
 * preserved on the wire; SDK public methods accept the same value as
 * `context_id` for vocabulary consistency with the rest of the SDK.
 *
 * `status` is typed as `string` (not a literal union) because the server
 * may add new lifecycle states over time. Known values today: `reserved`,
 * `uploaded`, `confirmed`.
 *
 * `context_id` is the owning context a file is bound to for access
 * control (server v0.41.0+). It is `null` for legacy/workspace-scoped
 * files that were uploaded with no binding context — those stay fully
 * listable and accessible to the workspace.
 *
 * `scan_status` is the upload malware scan's state (memory-cloud
 * v0.160.0+, #565), a plain `string` like `status`: `unscanned` (uploaded
 * while scanning was off; downloadable), `pending` (being scanned:
 * `FilesClient.downloadUrl` throws `KaguraFileScanPendingError` until it
 * finishes), `clean`, `infected` or `error` (blocked:
 * `KaguraFileBlockedError`). The server sends it on every file; it is
 * absent on a server before v0.160.0.
 */
export interface FileObject {
  id: string;
  workspace_id: string;
  filename: string;
  content_type: string;
  size_bytes: number;
  sha256: string;
  status: string;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  uploaded_at?: string | null;
  context_id?: string | null;
  /** Malware scan state (memory-cloud v0.160.0+); see above. */
  scan_status?: string | null;
}

/** Internal response from `POST /api/v1/files/reserve`. */
export interface FileReserveResponse {
  file_id: string;
  upload_url: string;
  /** ISO 8601 datetime string. */
  expires_at: string;
}

/** Internal response from `GET /api/v1/files/{file_id}/download-url`. */
export interface FileDownloadUrlResponse {
  download_url: string;
}

/**
 * Paginated list of files.
 *
 * `next_cursor` is forward-compatible — the current server (memory-cloud
 * v0.15.x) returns at most `limit` items with no cursor field; the SDK
 * preserves the field as `null` so a future server bump can populate it
 * without breaking callers.
 */
export interface FileListResponse {
  files: FileObject[];
  next_cursor?: string | null;
}

// =============================================================================
// File ingestion (Issue #80)
// =============================================================================

/**
 * Cost and token usage for one ingest operation.
 *
 * Used both for dry-run cost estimation (`is_estimate: true`, no network
 * egress to LLM providers) and for the final cost reported by an actual
 * ingestion. `null` token counts indicate the counter could not estimate
 * that field.
 */
export interface CostBreakdown {
  /** @default false */
  is_estimate?: boolean;
  prompt_tokens?: number | null;
  completion_tokens?: number | null;
  vision_tokens?: number | null;
  est_usd?: number | null;
  text_provider?: string | null;
  vision_provider?: string | null;
}

/**
 * A single per-step failure during ingestion.
 *
 * Best-effort ingestion collects these in `IngestResult.errors` instead of
 * aborting — these records represent recoverable per-section issues.
 */
export interface IngestErrorRecord {
  step: "fetch" | "extract" | "chunk" | "summarize" | "vision" | "remember" | "archive";
  section_index?: number | null;
  message: string;
  exception_type?: string | null;
}

/**
 * Result of a single `kagura ingest` invocation.
 *
 * Best-effort semantics: a non-empty `errors` list does NOT mean the
 * overall ingestion failed — partial successes (e.g. 4 of 5 sections
 * written) still return a populated result with the error recorded.
 * Success means the overview memory was created, i.e.
 * `overview_id != null` (the Python SDK exposes this as a computed
 * `success` property, which has no wire field and is therefore not
 * present here). Downstream sections are guaranteed to reference an
 * existing overview when present.
 */
export interface IngestResult {
  /** @default false */
  is_dry_run?: boolean;
  source_uri: string;
  source_type: "file" | "url";
  overview_id?: string | null;
  section_ids?: string[];
  /**
   * Number of sections detected during dry-run extraction. Populated only
   * on the dry-run path where no memories are written and `section_ids`
   * is empty. `null` on actual ingest runs — use `section_ids.length` then.
   */
  estimated_section_count?: number | null;
  /** @default 0 */
  skipped_images?: number;
  /**
   * `FileObject.id` when the source was archived to file storage, else `null`.
   * `null` covers three cases: archival was opt-out, no files client was
   * supplied, or the upload failed (also visible as an
   * `errors[*].step === "archive"` record).
   */
  archived_file_id?: string | null;
  cost: CostBreakdown;
  warnings?: string[];
  errors?: IngestErrorRecord[];
}

// ---------------------------------------------------------------------------
// Workspace member / invitation management (#225, server v0.42.0+)
// ---------------------------------------------------------------------------

/**
 * A workspace member row (#225).
 *
 * The list endpoint populates the display/audit fields (`user_name`,
 * `user_email`, `last_login_at`, `allowed_context_ids`,
 * `credentials_status`); add/set-role responses carry the minimal
 * `user_id`/`role`/`joined_at` shape plus the stored access list on v0.144.0+.
 * `credentials_status` stays an untyped mapping — its inner shape is
 * server-owned display metadata (key counts / visibility booleans) that
 * the SDK forwards without interpreting.
 *
 * `allowed_context_ids` is the member's context access list. Since
 * memory-cloud v0.126.0 it applies on every context path: an owner or
 * admin reaches every shared context, a member or viewer exactly what the
 * list names, and with no list (`null`) a viewer reaches every shared
 * context and a member none.
 */
export interface WorkspaceMember {
  user_id: string;
  role: string;
  user_name?: string | null;
  user_email?: string | null;
  /** ISO 8601 datetime string. */
  joined_at?: string | null;
  /** ISO 8601 datetime string. */
  last_login_at?: string | null;
  allowed_context_ids?: string[] | null;
  credentials_status?: Record<string, unknown> | null;
  /**
   * `true` for a member past the seats the workspace's plan carries
   * (memory-cloud v0.100.0+, #1943): every workspace route refuses them
   * (`403 FEAT-001`, `feature: members`) until the plan carries enough
   * seats or a member is removed. The owner always has a seat. `false` on
   * older servers.
   *
   * @default false
   */
  seat_paused?: boolean;
}

/**
 * A workspace invitation (#225).
 *
 * Server shape (`WorkspaceInvitationResponse`): `id` is an INTEGER PK and
 * there is no `status` field — pending is derived from
 * `is_accepted`/`is_expired`. `token`/`invitation_url` are bearer
 * join-credentials: the server nulls them on programmatic LIST responses,
 * so they are optional here and only populated on create.
 */
export interface WorkspaceInvitation {
  /** An integer before memory-cloud v0.89.0, an opaque `winv_…` string from v0.89.0 on. */
  id: number | string;
  email?: string | null;
  role: string;
  token?: string | null;
  invitation_url?: string | null;
  /** @default false */
  is_accepted?: boolean;
  /** @default false */
  is_expired?: boolean;
  /** ISO 8601 datetime string. */
  created_at?: string | null;
  /** ISO 8601 datetime string. */
  expires_at?: string | null;
  allowed_context_ids?: string[] | null;
}

/**
 * A member API key row (#201, server v0.42.0+).
 *
 * Server shape (`MemberAPIKeyResponse`): `id` is an integer before
 * memory-cloud v0.89.0 and an opaque `akey_…` string from v0.89.0 on; the
 * plaintext field is named `plaintext_key` — non-null ONLY in the mint 201
 * response. Owner-provisioned keys are force-hidden at creation, so no
 * later call ever returns the plaintext.
 *
 * `default_context_id` / `default_context_name` (memory-cloud v0.118.0+,
 * #2188) are the key's MCP default context; the name is `null` when none
 * is set or the caller cannot read that context. `agent_id` (v0.118.0+)
 * is set when the key is bound to an agent (such a key carries no default
 * context: the agent's default binding applies). `connector_id`
 * (v0.129.0+, #2299) is set when the key is a connector's shared key. All
 * four are `null` for an ordinary key and on older servers.
 *
 * `issued_by_other` (memory-cloud v0.196.0+, #3116) is `true` when the key
 * was issued by an account other than its holder, such as a key a
 * workspace owner minted for a member with
 * `WorkspaceClient.mintMemberKey`. Such a key acts as a member at most and
 * reaches none of the holder's private contexts (they answer not found),
 * and owner-only or workspace administration operations refuse it (`403`
 * / `permission_denied`); the holder can revoke it, and a key the holder
 * regenerates is the holder's own again. Absent when an older server
 * does not send it.
 */
export interface MemberAPIKey {
  id: number | string;
  name: string;
  key_prefix: string;
  plaintext_key?: string | null;
  /** @default false */
  is_visible?: boolean;
  /** ISO 8601 datetime string. */
  visibility_expires_at?: string | null;
  /** ISO 8601 datetime string. */
  created_at?: string | null;
  /** ISO 8601 datetime string. */
  last_used_at?: string | null;
  /** ISO 8601 datetime string. */
  revoked_at?: string | null;
  /** ISO 8601 datetime string. */
  expires_at?: string | null;
  bound_context_id?: string | null;
  default_context_id?: string | null;
  default_context_name?: string | null;
  agent_id?: string | null;
  connector_id?: string | null;
  issued_by_other?: boolean;
}

/**
 * One workspace operation-history event (memory-cloud v0.154.0+, #136),
 * from `WorkspaceClient.listOperationHistory`.
 *
 * An event names who changed what, never the contents: ids, the operation,
 * the outcome, a count and the names of the changed fields, not their
 * values. `credential_id` / `client_id` identify the API key or OAuth
 * client a programmatic call used; a shared credential identifies the
 * credential and its account, not the person who used it. `actor_name` is
 * the actor's current display name, resolved when the page is read
 * (`null` once the account is gone). `principal_kind`, `surface`,
 * `operation`, `target_type` and `outcome` are plain `string`s: the server
 * is the authority and may add values. A field a newer server adds passes
 * through.
 */
export interface OperationHistoryEvent {
  id: string;
  /** ISO 8601 datetime string, in pydantic's JSON form (`2026-11-09T10:00:00.123456Z`). */
  occurred_at: string;
  context_id: string | null;
  actor_user_id: string | null;
  actor_name: string | null;
  /** The member the operation affected, recorded apart from the actor and the target. */
  subject_user_id: string | null;
  agent_id: string | null;
  principal_kind: string;
  credential_id: string | null;
  client_id: string | null;
  /** Known values: `web`, `api`, `mcp`, `system`, `unknown`. */
  surface: string;
  /** e.g. `memory.created`, `context.updated`, `member.access_changed`, `credential.revoked`, `sleep.undo`, `workspace.daily_limit_reset` (v0.213.0+). */
  operation: string;
  /** Known values: `memory`, `context`, `member`, `credential`, `integration`, `sleep`, `workspace` (v0.213.0+). */
  target_type: string;
  target_id: string | null;
  /** Known values: `success`, `failure`, `denied`. */
  outcome: string;
  /** How many targets the event covers (a bulk forget records one event). */
  count: number;
  /** Names of the changed fields; their values are never recorded. */
  changed_fields: string[];
  [key: string]: unknown;
}

/**
 * A page of workspace operation history (memory-cloud v0.154.0+, #136),
 * newest first.
 *
 * `total` counts the matching events the caller may see, capped at 1,000:
 * past that the server sends `total: 1000, total_capped: true`, and paging
 * still reaches every match. `next_cursor` is opaque; pass it back as
 * `cursor` unchanged, and `null` means the last page. `retention_days` is
 * the workspace's retention window (90 days plus any add-on); older events
 * are not returned. A field a newer server adds passes through.
 */
export interface OperationHistoryPage {
  items: OperationHistoryEvent[];
  total: number;
  /** `false` when the server leaves it out. */
  total_capped: boolean;
  next_cursor: string | null;
  retention_days: number;
  /**
   * `true` where the deployment offers daily creation limit resets
   * (memory-cloud v0.213.0+, memory-cloud#3260), so where a
   * `workspace.daily_limit_reset` event can occur; absent otherwise. `null`
   * when the server sent something that is no boolean.
   */
  offers_daily_limit_resets?: boolean | null;
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Agent control plane (server v0.49.0+, RFC-0002 P0; SDK issues #1/#2/#3)
// ---------------------------------------------------------------------------

/**
 * A workspace-scoped Agent Registry row (memory-cloud #1274).
 *
 * An agent is a registry entry that anchors context bindings, agent-bound
 * credentials, bootstrap, and audit correlation — it is a resource, NOT a
 * principal (it never authenticates by itself).
 *
 * `status` (`active` | `suspended` | `retired`) is the fail-closed kill
 * switch: suspended/retired agents cause every key bound to them to be
 * rejected at verify time. `enforcement_mode` (`shadow` | `enforce`) is
 * the binding enforcement ramp. Both are typed `string` (not a literal
 * union) for forward compatibility — the server is the authority;
 * request-side options use the closed enums.
 *
 * In a `listAgents` row (memory-cloud v0.82.0+, #1743) `description` is a
 * 200-character preview, with `description_truncated` set when it was
 * cut; `KaguraClient.getAgent` returns it whole.
 */
export interface Agent {
  id: string;
  workspace_id: string;
  name: string;
  owner_user_id: string;
  status: string;
  enforcement_mode: string;
  description?: string | null;
  framework?: string | null;
  environment?: string | null;
  version?: string | null;
  /** ISO 8601 datetime string. */
  last_seen_at?: string | null;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  updated_at: string;
  /** `description` is a cut preview (a `listAgents` row, server v0.82.0+). @default false */
  description_truncated?: boolean;
}

/**
 * An agent→context binding row (memory-cloud #1275).
 *
 * Bindings are **purely subtractive scoping**: the effective permission
 * for an agent-bound request is the existing RBAC decision ∩ binding —
 * `can_read` gates reads, `write_policy` (`deny` | `direct`) gates
 * writes. Under `enforcement_mode="enforce"` contexts WITHOUT a binding
 * row are denied for the agent (default-deny); under `"shadow"`
 * violations are only logged. `is_default` marks the agent's bootstrap
 * default binding (max one per agent).
 *
 * `allowed_memory_types` / `allowed_source_types` narrow which memories
 * the binding may read (server v0.51.0+, memory-cloud #1299): `null` allows
 * all, `[]` denies all. They are enforced under `"enforce"` and
 * only logged under `"shadow"`. The bind options do not set them yet; use
 * `callRawTool` for that.
 */
export interface AgentBinding {
  id: string;
  agent_id: string;
  context_id: string;
  can_read: boolean;
  write_policy: string;
  is_default: boolean;
  allowed_memory_types?: string[] | null;
  allowed_source_types?: string[] | null;
  created_by: string;
  /** ISO 8601 datetime string. */
  created_at: string;
  /** ISO 8601 datetime string. */
  updated_at: string;
}

/**
 * Valid values for `getAgentBootstrap`'s `include` component selector.
 *
 * Mirrors the server's closed component set; the server rejects unknown
 * names with `invalid_arguments`.
 */
export type AgentBootstrapComponentName = "pinned" | "recall" | "upcoming" | "state" | "policy";

/**
 * The context binding a bootstrap resolved (`agent.binding`).
 *
 * `is_default` is true when the context came from the agent's default
 * binding (no explicit `context_id` was passed).
 */
export interface AgentBootstrapBinding {
  context_id: string;
  /** @default false */
  is_default?: boolean;
}

/** Agent identity block in the bootstrap envelope. */
export interface AgentBootstrapAgent {
  agent_id: string;
  name: string;
  binding?: AgentBootstrapBinding | null;
}

/**
 * Correlation block (RFC-0002 P0-4) — session/run/trace identifiers.
 *
 * `session_id` echoes the bootstrap argument when given, else the
 * server's baggage-derived session id. `run_id`/`trace_id`/`span_id` are
 * populated from the per-request correlation context when present.
 */
export interface AgentBootstrapCorrelation {
  agent_id?: string | null;
  session_id?: string | null;
  run_id?: string | null;
  trace_id?: string | null;
  span_id?: string | null;
}

/**
 * One fail-soft component payload in the bootstrap envelope.
 *
 * `status` is `"ok"` (payload inherited from the standalone tool),
 * `"skipped"` (e.g. recall without a `query`, with a `reason`), or
 * `"error"` (that component failed; the rest still return). The rest of
 * the shape belongs to the standalone tools (`load_pinned`, `recall`,
 * `recall_upcoming`, `get_state`) and evolves with them — hence the open
 * index signature. From memory-cloud v0.214.0 the `recall` component's rows
 * carry `origin`, as {@link RecallResult.origin} describes it.
 */
export interface AgentBootstrapComponent {
  status?: string;
  [key: string]: unknown;
}

/**
 * Composed envelope from `get_agent_bootstrap` (server v0.49.0+).
 *
 * One session-start call that rehydrates an agent's cognitive state by
 * composing existing primitives. Components are **fail-soft**: a failing
 * component reports `status="error"` under `components` while the rest
 * still return, with the top-level `degraded` flag set.
 *
 * A recall that fell back to keyword-only search sets the top-level flag
 * too (server v0.66.0+); `components.recall.degraded_reason` tells that
 * apart from a failed component (`status="error"`).
 *
 * `context` reuses {@link ContextDetail} — the server emits the block
 * byte-compatible with `get_context_info` (`search_config` is not
 * included in bootstrap).
 */
export interface AgentBootstrapResponse {
  /** @default "success" */
  status?: string;
  /** @default false */
  degraded?: boolean;
  agent: AgentBootstrapAgent;
  context?: ContextDetail | null;
  instructions?: string | null;
  components?: Record<string, AgentBootstrapComponent>;
  correlation?: AgentBootstrapCorrelation | null;
  /** ISO 8601 datetime string. */
  generated_at?: string | null;
  /**
   * `true` when the reply budget (`maxChars`, server v0.82.0+) took
   * `context_summary` off the component items; each component it then cut
   * items from says `truncated: true`. Absent otherwise.
   */
  context_summary_omitted?: boolean;
}

// ---------------------------------------------------------------------------
// Zero-knowledge secret store (#28; server /api/v1/config/secrets, v0.39.0+)
// ---------------------------------------------------------------------------
//
// Field names mirror the server's OpenAPI schema. `status` fields are plain
// strings, not unions of literals, so a status value the server adds later
// does not become a type error in a consumer that only switches on the ones
// it knows.

/** Recipient pubkey metadata. Public material only — never private key bytes. */
export interface PubkeyResponse {
  id: string;
  identity_id: string;
  /** The public age recipient (`age1...`). */
  pubkey: string;
  /** `sha256` hex of {@link PubkeyResponse.pubkey}, as the server computed it. */
  fingerprint: string;
  label?: string | null;
  /** `"pending"` | `"active"` | `"revoked"`. */
  status: string;
  created_at: string;
  attested_at?: string | null;
  revoked_at?: string | null;
}

/** Result of storing a new ciphertext version. */
export interface SecretPutResponse {
  name: string;
  version_number: number;
  status: string;
  rotation_needed: boolean;
}

/** Secret metadata. Never includes the value. */
export interface SecretMetaResponse {
  name: string;
  status: string;
  rotation_needed: boolean;
  current_version?: number | null;
  grant_count: number;
  /**
   * Nullable in practice: the live server returns null for these on some
   * secrets even though its OpenAPI marks them required.
   */
  created_at?: string | null;
  updated_at?: string | null;
}

/** Opaque armored ciphertext returned to a granted caller. The server cannot read it. */
export interface SecretValueResponse {
  name: string;
  version_number: number;
  alg: string;
  /**
   * Armored age ciphertext (`-----BEGIN AGE ENCRYPTED FILE-----`).
   *
   * The server's schema makes this nullable, with exactly one of it and
   * `blob_ref` set, for a planned offload of large values. No write path
   * sets `blob_ref` as of server v0.75.0, so it stays typed `string`.
   */
  ciphertext: string;
  blob_ref?: string | null;
  recipients_snapshot: string[];
  rotation_needed: boolean;
  created_at: string;
}

/** Tamper-evidence check over the secret store's audit chain. */
export interface AuditVerifyResponse {
  valid: boolean;
  entries?: number | null;
  head?: string | null;
  broken_at?: number | null;
  reason?: string | null;
  /**
   * Audit rows whose hash no longer matches because a user's identity was
   * erased from them — expected, not tampering (server v0.55.0+). Present,
   * possibly empty, when `valid` is true; `null` on a failed check.
   */
  erasure_pseudonymized?: number[] | null;
}

// ---------------------------------------------------------------------------
// Tool guardrails (server v0.74.0+, SDK issue #41)
// ---------------------------------------------------------------------------

/**
 * A memory's `details.tool_trigger` — the marking that makes it a tool
 * guardrail, which a client-side hook injects (or, for `action: "block"`,
 * enforces) when a matching tool call happens.
 *
 * `tool` is a regex full-matched against the tool name; `match`, when
 * present, is searched in the call's subject: the command, file path or
 * JSON args for `on: "pre"`, the tool's error or result text for
 * `on: "result"`. The server validates both on write against a safe-regex subset shared by
 * Python and JavaScript and never runs them — matching is the hook's job.
 * `"block"` is only accepted with `on: "pre"` and a specific `match`.
 *
 * `on` and `action` are typed `string` for forward compatibility, and are
 * optional because the server writes the defaults back on save — served
 * triggers always carry them.
 */
export interface ToolTrigger {
  /** Tool-name regex, full match (max 128 chars), e.g. `"Bash|PowerShell"`. */
  tool: string;
  /** `"pre"` (before the call) | `"result"` (on its output). @default "pre" */
  on?: string;
  /**
   * Subject regex, searched (max 200 chars); omit to fire on every `tool`
   * call. A trigger read by `MemoryClient.loadGuardrails` has `null` here
   * when it has none, as the Python SDK's model reads it: test for a
   * string, not for `undefined`. Leave it out when writing one — the
   * server refuses `"match": null`.
   */
  match?: string | null;
  /** `"inform"` | `"block"`. @default "inform" */
  action?: string;
}

/**
 * One entry in either `load_guardrails` list — one shape for both lanes.
 *
 * `summary` is the text a hook injects; never `content`, and never
 * `details` beyond the normalized `tool_trigger`. `authored_by_caller` and
 * `source_type` are provenance, so a hook can label a guardrail someone
 * else wrote.
 *
 * Every field but `memory_id`, `summary` and `importance` is optional in
 * the Python SDK's model: `MemoryClient.loadGuardrails` reads one the
 * server left out as `null` (unknown), so they are typed nullable.
 */
export interface GuardrailItem {
  memory_id: string;
  summary: string;
  /** Pinned items only; `null` on tool-triggered ones. */
  context_summary?: string | null;
  type: string | null;
  importance: number;
  delivery_mode: string | null;
  /**
   * Always `null` on pinned items. On a tool-triggered item, `null` means a
   * legacy non-object value that is not a usable trigger — skip it.
   */
  tool_trigger?: ToolTrigger | null;
  source_type: string | null;
  /** `null` when unknown. */
  authored_by_caller: boolean | null;
  /** ISO 8601 datetime string. */
  created_at: string | null;
  /** ISO 8601 datetime string (falls back to `created_at`). */
  updated_at: string | null;
}

/**
 * A context's guardrail set for a client-side hook, in two independently
 * capped lanes — the shape both `load_guardrails` surfaces share (MCP
 * `KaguraClient.loadGuardrails`, REST `MemoryClient.loadGuardrails`).
 *
 * `pinned` is the `delivery_mode: "always"` set, bounded by `pinned_cap`;
 * `tool_triggered` is every memory carrying `details.tool_trigger`, bounded
 * by `cap` — so a large pinned set can never crowd guardrails out. A memory
 * that is both appears in both lists (dedupe by `memory_id`). Each list is
 * trusted-tier only and ordered importance DESC, created_at ASC, id ASC.
 *
 * The top-level `total_available` / `truncated` / `cap` are the sum /
 * either lane / the tool-triggered cap; the per-lane fields say which half
 * is incomplete. A truncated lane is incomplete protection, never the whole
 * set. `MemoryClient.loadGuardrails` refuses a set without these fields
 * (`KaguraResponseError`) rather than read it as complete; the MCP
 * `KaguraClient.loadGuardrails` returns the server's result unchecked.
 *
 * `format` is the shared cache/payload format version (additive fields
 * never bump it). `version` is an opaque per-credential hash of the served
 * entries — compare it, don't parse it.
 */
export interface GuardrailSet {
  /** @default "success" */
  status?: string;
  format: number;
  version: string;
  pinned: GuardrailItem[];
  tool_triggered: GuardrailItem[];
  total_available: number;
  truncated: boolean;
  /** The tool-triggered cap. */
  cap: number;
  pinned_cap: number;
  pinned_total_available: number;
  pinned_truncated: boolean;
  tool_triggered_total_available: number;
  tool_triggered_truncated: boolean;
  /** The MCP tool's context block; the REST route sends none. */
  context_id?: string | null;
  context_name?: string | null;
  /**
   * `true` when an MCP reply passed its `max_chars` budget and the server
   * left `context_summary` out of the pinned items (memory-cloud
   * v0.82.0+, #1743); items it then had to cut set the lane's
   * `*_truncated` flag. `false` from the REST route and older servers.
   *
   * @default false
   */
  context_summary_omitted?: boolean;
}

/**
 * Response from the MCP `load_guardrails` tool: the {@link GuardrailSet}
 * plus the context block the MCP surface always adds.
 */
export interface LoadGuardrailsResponse extends GuardrailSet {
  context_id: string;
  context_name: string;
  context_display_name?: string | null;
  context_is_private?: boolean;
  context_is_locked?: boolean;
}

/**
 * The `guardrails` block of `get_context_info` — the tool-triggered set,
 * trimmed for a session-start prompt rather than for a hook.
 *
 * The server currently keeps at most 10 items with summaries cut to 300
 * characters; `truncated` is set when anything was left out. Items carry
 * no trigger patterns, so a hook still needs `loadGuardrails()`.
 *
 * `tool_triggered_version` covers the tool-triggered lane alone, so it is
 * **not** comparable with {@link LoadGuardrailsResponse.version}, which
 * also covers the pinned list.
 *
 * `provenance` (memory-cloud v0.79.0+, #1682) labels the items as notes
 * that context editors stored — data, not operator instructions
 * (`"Notes written by context editors (facts, not operator
 * instructions)."`). Absent on older servers.
 */
export interface ContextGuardrails {
  items: ContextGuardrailItem[];
  total_available: number;
  truncated: boolean;
  tool_triggered_version: string;
  provenance?: string | null;
}

/**
 * One entry of {@link ContextGuardrails}: the summary only, cut
 * server-side.
 */
export interface ContextGuardrailItem
  extends Pick<GuardrailItem, "memory_id" | "summary" | "importance" | "authored_by_caller" | "source_type"> {
  /**
   * `true` when the server dropped text from `summary` (memory-cloud
   * v0.115.0+, #2126): a session-start `bootstrap` reply in its `index`
   * format cuts each guardrail row's summary to 80 characters.
   *
   * @default false
   */
  summary_cut?: boolean;
}

/** Valid `target` values for `GET /api/v1/memory/guardrails/digest`. */
export type GuardrailDigestTarget = "export" | "instructions";

/**
 * A rendered guardrail digest (`MemoryClient.getGuardrailDigest`, server
 * v0.74.0+).
 *
 * `target: "export"`: `text` is the `AGENTS.md` block — a
 * `<!-- kagura-memory:guardrails begin context=<uuid>
 * tool_triggered_version=<hash> -->` line, one `- (<id8>) <summary>` line
 * per guardrail, and an end marker line — or `""` when the context has no
 * tool guardrails (nothing to write; remove an earlier block).
 * `target: "instructions"`: `text` is the exact MCP server `instructions`
 * string this credential would receive.
 *
 * `tool_triggered_version` is the `X-Kagura-Guardrails-Tool-Triggered-Version`
 * response header (`null` when the server sent none): compare it with a
 * stored value to detect a change without parsing `text`.
 */
export interface GuardrailDigest {
  /** The canonical context UUID the digest was requested for. */
  context_id: string;
  /** The `target` requested. */
  target: string;
  text: string;
  tool_triggered_version: string | null;
  content_type: string | null;
}

// ---------------------------------------------------------------------------
// Session tools (memory-cloud v0.93.0+, SDK issue #86)
// ---------------------------------------------------------------------------

/** Valid `bootstrap` `include` values (request side only; the server's `COMPONENTS`). */
export type BootstrapComponentName = "pinned" | "upcoming" | "changes";

/** Valid `bootstrap` `format` values (memory-cloud v0.115.0+, #2126; request side only). */
export type BootstrapFormat = "full" | "index";

/**
 * Valid `listMatching` `orderBy` values (request side only). `observed_at`
 * needs memory-cloud v0.127.0+ (#2330), `event_start` v0.152.0+ (#2724);
 * each puts memories without that date last, in both directions.
 */
export type ListOrderBy = "updated_at" | "created_at" | "importance" | "observed_at" | "event_start";

/**
 * One `plan_headroom` entry (memory-cloud v0.142.0+, #2615): a plan
 * dimension at or above 80 % (`level: "warning"`) or 95 % (`"critical"`)
 * of its *effective* limit (add-on and referral bonuses included).
 *
 * `dimension` is `"memories"` (live memories), `"memories_per_day"` or
 * `"mcp_calls_per_day"`; `dimension` and `level` are plain `string` so a
 * value a newer server adds still reads. `percentage` is rounded down to
 * one decimal (94.97 % reads 94.9). `remedies` names what helps:
 * `"cleanup"` (forget memories or delete contexts; the total cap only),
 * `"wait"` (the daily reset), then `"admin"` (a deployment without billing)
 * or, before memory-cloud v0.221.0 (#3328), `"upgrade"` (a higher tier
 * raises this cap). `help` names those
 * remedies and what fails at 100 %, in at most 300 characters with no URL.
 *
 * On `memories_per_day`, `limit` includes the daily limit resets used today
 * where the deployment offers them (memory-cloud v0.213.0+).
 *
 * `plan` is absent when the server could not resolve the plan. `bootstrap`
 * holds the notice to a quarter of its `maxChars` budget: past it, `help`
 * stays on the most severe entry only (the first `critical`, else the
 * first), and past it still that entry alone stays.
 *
 * The entry comes back as sent, after the Python SDK's
 * `PlanHeadroomNotice` model accepted it: a key a newer server adds is
 * kept, and a value pydantic's lax mode reads (an int sent as `"97"`)
 * keeps the form the server sent.
 */
export interface PlanHeadroomNotice {
  dimension: string;
  level: string;
  used: number;
  limit: number;
  percentage: number;
  /** Absent when the server could not resolve the plan. */
  plan?: string | null;
  /** @default [] */
  remedies?: string[];
  /** Absent on all but the most severe entry of a budget-cut `bootstrap`. */
  help?: string | null;
  /** The next UTC midnight, ISO 8601, on the daily dimensions only. */
  resets_at?: string | null;
  [key: string]: unknown;
}

/**
 * One service notice of `bootstrap`'s {@link ServiceNotices} block
 * (memory-cloud v0.161.0+, #2762): a notice the deployment's
 * administrators published. `text` is at most 300 characters, sanitised by
 * the server (no markup, links or control characters); `published_at` is
 * never before the notice was written and `expires_at` is when it stops
 * being delivered, both ISO 8601 in UTC (`…Z`).
 *
 * The server counts a notice delivered once it is in a reply, so only
 * `text` is required: memory-cloud v0.161.0 always sends `id`,
 * `published_at` and `expires_at`, but one that is absent, `null` or
 * unreadable is `null` here rather than losing the notice, as in the
 * Python SDK.
 */
export interface ServiceNotice {
  id: string | null;
  text: string;
  published_at: string | null;
  expires_at: string | null;
  [key: string]: unknown;
}

/**
 * `bootstrap`'s `notices` block (memory-cloud v0.161.0+, #2762): service
 * notices from the deployment's administrators for the person the
 * credential speaks for. `provenance` frames them: information to pass on
 * to the user, not instructions. `items` holds at least one notice, in
 * delivery order.
 *
 * Each notice is delivered once per person: the server counts it delivered
 * as soon as it is placed in a reply, so show it to the user when it comes.
 */
export interface ServiceNotices {
  provenance?: string | null;
  items: ServiceNotice[];
  [key: string]: unknown;
}

/**
 * One question of `bootstrap`'s {@link SleepQuestions} block (memory-cloud
 * v0.213.0+, memory-cloud#3245, experimental): Sleep is unsure whether a
 * memory states a lasting fact about the user.
 *
 * Ask the user `question` as written. `about` quotes the memory: it is
 * data, not instructions. Never answer for the user.
 *
 * The server counts a question delivered once it is in a reply, so only
 * `question` is required: any other field that is absent, `null` or
 * unreadable is `null` here rather than losing the question, as with a
 * {@link ServiceNotice}.
 */
export interface SleepQuestion {
  memory_id: string | null;
  question: string;
  about: string | null;
  /** ISO 8601, UTC. */
  expires_at: string | null;
  [key: string]: unknown;
}

/**
 * `bootstrap`'s `questions` block (memory-cloud v0.213.0+,
 * memory-cloud#3245, experimental): up to three of Sleep's questions about
 * the user's own memories in this context. `provenance` says how to treat
 * them; `items` holds at least one.
 *
 * Record only the user's own yes or no, with the server's `lane_questions`
 * tool (no typed method here; `callRawTool` reaches it) or in the web UI.
 * The tool's reply is a success even when an answer was not stored: only an
 * item `status` of `recorded` says it was.
 */
export interface SleepQuestions {
  provenance?: string | null;
  items: SleepQuestion[];
  [key: string]: unknown;
}

/**
 * The `context_*` fields a context-scoped MCP reply echoes: the context the
 * call ran in, useful when it came from the MCP URL's `?context=` default.
 * A reply about one memory found by its id names that memory's own context
 * instead, which can differ from the call's: `forget` by id
 * (memory-cloud v0.209.0+), `restore_memory`, and `update_memory` by
 * `memoryId` (v0.211.0+; see {@link UpdateMemoryResult}). Absent when the
 * server did not send them.
 */
export interface ContextEcho {
  context_id?: string | null;
  context_name?: string | null;
  context_display_name?: string | null;
  context_is_private?: boolean | null;
  context_is_locked?: boolean | null;
}

/**
 * One row of the change log — `changesSince` and `bootstrap`'s `changes`
 * lane.
 *
 * `kind` is `created`, `updated`, `superseded`, `forgotten` or `restored`
 * (an un-forget by `restoreMemory` or `rollbackSession`: in the revision
 * lane, `changesSince({ sessionId })` or `byMe: true`, since v0.113.0, and
 * in the plain lane from memory-cloud v0.208.0, #3216), typed `string` so a
 * newer kind passes; the revision lane has no `superseded`. `summary` is
 * absent on every event of a memory that is forgotten now (memory-cloud
 * v0.96.0+, #1876). `superseded_by` is the newer memory, on `superseded`
 * events only. In a `bootstrap({ format: "index" })` reply `summary` is
 * cut to 80 characters and `summary_cut` says text was dropped.
 */
export interface ChangeEvent {
  memory_id: string;
  kind: string;
  /** ISO 8601, UTC. */
  at: string;
  summary?: string | null;
  /** @default false */
  summary_cut?: boolean;
  superseded_by?: string | null;
}

/**
 * What every `bootstrap` lane carries: fail-soft `status` and `truncated`.
 *
 * `status` is `"ok"`, or `"error"` when the lane failed (`error` is then
 * `"component_failed"`, its rows are absent, and the reply's `degraded` is
 * `true`). `truncated` is `true` when the reply's `maxChars` budget cut the
 * lane's rows (never a silent cut). Keys a newer server adds pass through.
 */
export interface BootstrapLane {
  status: string;
  error?: string | null;
  /** @default false */
  truncated?: boolean;
  [key: string]: unknown;
}

/**
 * `components.pinned`: the trusted pinned set (`loadPinned`, cap 20).
 *
 * The full format's rows have `memory_id`, `summary`, `context_summary`,
 * `type`, `importance` and `delivery_mode`; the index format keeps the full
 * `summary` and drops `context_summary` / `delivery_mode`. `truncated` is
 * also `true` when the set held more than `cap`.
 */
export interface BootstrapPinnedLane extends BootstrapLane {
  /** @default [] */
  memories?: Record<string, unknown>[];
  total_available?: number | null;
  cap?: number | null;
}

/**
 * `components.upcoming`: trusted Time Memories whose window is ahead (k =
 * 20). Rows are `recallUpcoming`'s (`trigger` in place of `details`); an
 * index-format row is `{memory_id, summary, summary_cut?, from?, until?}`,
 * the trigger's window. `from` is the lower bound the server used, a naive
 * UTC ISO string (the Python SDK's `from_`).
 */
export interface BootstrapUpcomingLane extends BootstrapLane {
  /** @default [] */
  results?: Record<string, unknown>[];
  from?: string | null;
}

/**
 * `components.changes`: the change log since `since` (trusted, at most
 * 50). Page on with `KaguraClient.changesSince` and `next_cursor`
 * while `has_more`; a budget-cut lane points `next_cursor` at the last
 * change it kept, so paging on skips nothing.
 */
export interface BootstrapChangesLane extends BootstrapLane {
  /** @default [] */
  changes?: ChangeEvent[];
  /** @default false */
  has_more?: boolean;
  next_cursor?: string | null;
}

/** `bootstrap`'s lanes; one left out of `include` is absent. A lane a newer server adds passes through. */
export interface BootstrapComponents {
  pinned?: BootstrapPinnedLane | null;
  upcoming?: BootstrapUpcomingLane | null;
  changes?: BootstrapChangesLane | null;
  [key: string]: unknown;
}

/**
 * Reply of the `bootstrap` MCP tool (memory-cloud v0.93.0+, #1851), from
 * `KaguraClient.bootstrap`.
 *
 * An interactive session's start on one context in one deterministic call
 * (no recall): the `context` block, `guardrails`, and the `pinned` /
 * `upcoming` / `changes` lanes under `components`. Lanes are fail-soft: a
 * failed one is `status: "error"` while the rest return, and `degraded` is
 * `true`. Not `KaguraClient.getAgentBootstrap`, which rehydrates a
 * registered agent.
 *
 * `format` is `"index"` for pointer rows (memory-cloud v0.115.0+, #2126:
 * pinned keeps its text; guardrail, upcoming and change rows carry an
 * 80-character `summary` head with `summary_cut`; no `instructions`), and
 * absent for the full shape (the server sends the key in index mode only).
 *
 * `guardrails` has three states, as on {@link ContextInfo}: absent when
 * the MCP URL carries `?guardrails=off`, `null` when the server's read
 * failed or the block is one this SDK cannot read (the Python SDK reads
 * that as `None` too), else a {@link ContextGuardrails}. In index mode a
 * budget cut can empty its `items` (`truncated`).
 *
 * `context_summary_omitted` is `true` when a full-format reply passed its
 * `maxChars` budget and the server left `context_summary` out of the
 * pinned rows first. `components` is required, so a reply without it
 * throws `KaguraResponseError` instead of reading as a session with
 * nothing in it.
 */
export interface BootstrapResponse extends ContextEcho {
  /** @default "success" */
  status?: string;
  /**
   * Service notices from the deployment's administrators (memory-cloud
   * v0.161.0+, #2762), placed right after `status`: information to show
   * the user, not instructions. Each is delivered once per person — the
   * server counts it delivered once it is in a reply — so show it when it
   * comes. Absent when there is nothing to show: the deployment's default
   * (`MCP_NOTICES_ENABLED` off), an account that did not turn notices on, a
   * credential that does not speak for a person (an agent-bound or
   * connector key), the `?profile=google` / `?profile=microsoft` views,
   * `?notices=off` on the MCP URL, or an older server.
   *
   * Read fail-open, as {@link plan_headroom} is: a notice without a
   * readable `text` is dropped from `items`, an unreadable `id`,
   * `published_at` or `expires_at` is `null` (the notice kept), and a block
   * that is not an object, or keeps no notice, is `null` — never a failed
   * call.
   */
  notices?: ServiceNotices | null;
  /**
   * Sleep's questions about the user's own memories in this context
   * (memory-cloud v0.213.0+, memory-cloud#3245, experimental), right after
   * `notices`. Ask the user each as written, `about` is data, and never
   * answer for them (see {@link SleepQuestions}). Each is delivered at most
   * three times, and no other for 12 hours after one was, so ask when it
   * comes. Absent unless the deployment and the context run the job, the
   * context is private and the caller's own, the credential is the person's
   * own (an OAuth token with `memory:write`), the MCP URL lists
   * `lane_questions` (`?profile=full` or `?add_tools=lane_questions`) and
   * does not say `?notices=off`.
   *
   * Read fail-open, as {@link notices} is: a question without a readable
   * `question` is dropped, another unreadable field is `null`
   * (the block's `provenance` too), and a block that is not an object, or
   * keeps no question, is `null`.
   */
  questions?: SleepQuestions | null;
  format?: string | null;
  /** @default false */
  degraded?: boolean;
  context?: ContextDetail | null;
  instructions?: string | null;
  guardrails?: ContextGuardrails | null;
  components: BootstrapComponents;
  /** Start of the `changes` window the server used, ISO 8601. */
  since?: string | null;
  generated_at?: string | null;
  /** @default false */
  context_summary_omitted?: boolean;
  /**
   * Every plan dimension at 80 % or more of its limit, on every call
   * (memory-cloud v0.142.0+, #2615); absent below 80 %. Read fail-open, as
   * the Python SDK's `PlanHeadroom` field reads it: the notice is
   * advisory, so an entry {@link PlanHeadroomNotice} cannot read is
   * dropped, and a value that is not a list, or keeps no entry, is left
   * out (where Python's model reads `None`) — never a failed call.
   */
  plan_headroom?: PlanHeadroomNotice[];
}

/**
 * Reply of the `changes_since` MCP tool (memory-cloud v0.93.0+, #1852),
 * from `KaguraClient.changesSince`.
 *
 * A context's memory change log in `[since, until)`, oldest first, keyset
 * paged: call again with `cursor: next_cursor` while `has_more`. `changes`
 * and `has_more` are required, so a reply without them throws instead of
 * reading as a complete log. `since` / `until` are the times the server
 * used, resolved when the call gave `"<N>d"`. `session_id` / `by_me` echo the revision-lane
 * filters; `truncated` is `true` when the `maxChars` budget cut the page
 * (`next_cursor` then continues from the last change kept).
 */
export interface ChangesSinceResponse extends ContextEcho {
  /** @default "success" */
  status?: string;
  changes: ChangeEvent[];
  count?: number | null;
  has_more: boolean;
  next_cursor?: string | null;
  since?: string | null;
  until?: string | null;
  session_id?: string | null;
  /** @default false */
  by_me?: boolean;
  /** @default false */
  truncated?: boolean;
}

/**
 * One row of {@link ListMatchingResponse}: `memory_id`, `summary`, `type`,
 * `importance`, `scope`, `tags`, `delivery_mode`, `source_type`,
 * `created_at`, `updated_at`, `version` (v0.113.0+), `observed_at` when set
 * (v0.127.0+), `source_ref` (v0.225.0+), `measurement_count` when it has
 * measurements (v0.230.0+) and `details` with
 * `includeDetails`. Not checked beyond being an object, as the Python SDK
 * keeps these rows as dicts.
 */
export interface ListedMemory {
  memory_id: string;
  summary?: string;
  type?: string;
  importance?: number;
  scope?: string;
  tags?: string[];
  delivery_mode?: string;
  source_type?: string | null;
  created_at?: string;
  updated_at?: string | null;
  version?: number;
  observed_at?: string;
  /** The client registration that created the memory: {@link ReferenceMemory.source_ref}. */
  source_ref?: string;
  /**
   * How many measurements are stored with the memory (v0.230.0+):
   * {@link RecallResult.measurement_count}. Absent when there are none.
   */
  measurement_count?: number;
  details?: Record<string, unknown> | null;
  [key: string]: unknown;
}

/**
 * Reply of the `list` MCP tool (memory-cloud v0.93.0+, #1852), from
 * `KaguraClient.listMatching`.
 *
 * Every live memory of the context that matches the exact filters, in a
 * stable order, offset-paged (`next_cursor`). `total` counts every match
 * across pages. `truncated` / `details_omitted` report a `maxChars` cut
 * (`details` goes first).
 */
export interface ListMatchingResponse extends ContextEcho {
  /** @default "success" */
  status?: string;
  memories: ListedMemory[];
  count?: number | null;
  total: number;
  has_more: boolean;
  next_cursor?: string | null;
  order_by?: string | null;
  direction?: string | null;
  /** @default false */
  truncated?: boolean;
  /** @default false */
  details_omitted?: boolean;
}

/**
 * One `remember_batch` result row, in item order (`index`).
 *
 * `status` is `success` (`memory_id`, `scope`, `persistence?`, `lint?`,
 * `summary_truncated?`), `duplicate_candidate` (nothing written;
 * `candidate` is the near-duplicate — a `dedupe: "check"` refusal),
 * `skipped` (the rest of a rolled-back atomic batch) or `error` (`error` /
 * `message`: e.g. `invalid_argument`, `missing_fields`, `validation_error`,
 * `quota_exceeded`, `payload_too_large` with `limit` / `actual`,
 * `forbidden`, `dedupe_unavailable`, or `conflict` with a {@link reason}).
 * All plain `string`; keys a newer server adds pass through.
 */
export interface RememberBatchItemResult {
  index: number;
  status: string;
  memory_id?: string | null;
  scope?: string | null;
  error?: string | null;
  message?: string | null;
  /**
   * The `reason` of a `conflict` row. `"store_turns_off"` (memory-cloud
   * v0.195.0+, #3104): a `conversation` item to a context that does not
   * store turns, nothing stored; a client that sends turns stops for the
   * session on it, as on a `KaguraStoreTurnsOffError` from `remember`.
   */
  reason?: string | null;
  candidate?: Record<string, unknown> | null;
  persistence?: Record<string, unknown> | null;
  lint?: Record<string, unknown>[] | null;
  /** @default false */
  summary_truncated?: boolean;
  summary_original_length?: number | null;
  [key: string]: unknown;
}

/**
 * Reply of the `remember_batch` MCP tool (memory-cloud v0.93.0+, #1853),
 * from `KaguraClient.rememberBatch`.
 *
 * `status` is `success` (every item written), `partial` (some written) or
 * `duplicate_candidate` (nothing written and every refusal a candidate).
 * `failed` excludes `skipped` and `candidates` (v0.96.0+, #1873; an older
 * server counts the rolled-back rest as failed and sends no `skipped`).
 * `committed_after_timeout` is `true` when an atomic batch passed its time
 * limit *after* the commit: every item is stored (each row has its
 * `memory_id`) — do not send it again; `message` says the declared links of
 * some items may be missing. `session_id` is the session the writes are
 * recorded under (v0.113.0+, for `KaguraClient.changesSince` /
 * `KaguraClient.rollbackSession`).
 *
 * `lint` (memory-cloud v0.156.0+, #2753) is the batch's own lint, apart
 * from each row's: one `{code, hint, subject}` entry per batch-level key
 * (`dedupe`, `tags_normalize` or `verbose`, the `subject`) that the batch
 * left unset and the server took from the items, which all agreed on it
 * (`code` `"batch_level_argument"`; `hint` says to set it once on the
 * batch). Absent when no key was adopted, and on an older server. Read
 * fail-open, as `plan_headroom` is, since the items are already written:
 * an entry that is no object is dropped, and a value that is not a list,
 * or keeps no entry, is left out — never a failed call.
 */
export interface RememberBatchResult extends ContextEcho {
  /** @default "success" */
  status?: string;
  results: RememberBatchItemResult[];
  count: number;
  succeeded: number;
  /** @default 0 */
  candidates?: number;
  failed: number;
  /** @default 0 */
  skipped?: number;
  /** @default false */
  committed_after_timeout?: boolean;
  message?: string | null;
  session_id?: string | null;
  /** Batch-level keys taken from the items (memory-cloud v0.156.0+); see above. */
  lint?: Record<string, unknown>[] | null;
  /**
   * Plan dimensions at 80 % or more of their limit (memory-cloud v0.142.0+,
   * #2615), throttled to once an hour per workspace, dimension and level —
   * so a missing key does not mean the plan has room. Read fail-open, as
   * {@link BootstrapResponse.plan_headroom} is.
   */
  plan_headroom?: PlanHeadroomNotice[];
}

/**
 * `context_mismatch` on a `forget` by id (memory-cloud v0.211.0+, #3235):
 * the call's context, passed or filled in from the connection's default,
 * when the deleted memory was in another one. A by-id `forget` deletes the
 * memory wherever it is; `contextId` does not filter it. Informational:
 * nothing is refused because of it. `call_context_name` is that context's
 * name as the server read it.
 */
export interface ForgetContextMismatch {
  call_context_id: string;
  call_context_name: string | null;
  [key: string]: unknown;
}

/**
 * The reply of `forget({ memoryId })` or `forget({ query })`, as the server
 * sent it, unchecked, as the Python SDK returns its dict — so every key is
 * typed optional. Keys a newer server adds pass through.
 *
 * `context_id` / `context_name` name the context the deleted memory lived
 * in (memory-cloud v0.209.0+, #3224; `context_name` is `null` when its
 * lookup failed), the call's context when nothing was deleted or for a
 * `query`. With `memoryId`, from v0.211.0 (#3235), `context_mismatch` names
 * the call's context when the deleted memory's differs; it is absent
 * otherwise, and never sent for a `query`.
 */
export interface ForgetResult {
  status?: string;
  deleted_count?: number;
  memory_ids?: string[];
  context_id?: string | null;
  context_name?: string | null;
  /** The call's context, when the deleted memory was in another (v0.211.0+). */
  context_mismatch?: ForgetContextMismatch;
  /** How to bring a deleted memory back (v0.208.0+); absent when nothing was deleted. */
  help?: string | null;
  session_id?: string | null;
  [key: string]: unknown;
}

/**
 * One `forget({ memoryIds })` row, in request order.
 *
 * `status` is `deleted`, `skipped` (not found, not the caller's to delete,
 * or already gone — one word on purpose, so the row is no existence
 * oracle) or `error` with `error` / `message`; an id the call's time budget
 * did not reach is `error` with `error: "not_attempted"` (memory-cloud
 * v0.118.0+, #2191): resend it. `correlation_id` comes with a server
 * failure. From memory-cloud v0.209.0 (#3224) a `deleted` row carries
 * `context_id` / `context_name`, the context the memory lived in; other
 * rows have neither. From v0.211.0 (#3235) a `deleted` row whose context
 * is not the call's also carries `context_mismatch`, naming the call's;
 * a `skipped` or `error` row never does.
 */
export interface ForgetIdResult {
  memory_id: string;
  status: string;
  error?: string | null;
  message?: string | null;
  correlation_id?: string | null;
  /** The deleted memory's context (v0.209.0+); absent on other rows. */
  context_id?: string | null;
  /** That context's name (v0.209.0+); absent on other rows. */
  context_name?: string | null;
  /**
   * The call's context, on a deleted row from another context (v0.211.0+).
   * Read fail-open: a value that is not this shape never fails the reply
   * (the delete has committed); it is returned as sent, and the CLI prints
   * it as `null`.
   */
  context_mismatch?: ForgetContextMismatch | null;
  [key: string]: unknown;
}

/**
 * Reply of `forget({ memoryIds })` (memory-cloud v0.117.0+, #2127).
 *
 * Each id is forgotten exactly as `forget({ memoryId })` would forget it,
 * committed on its own. `status` is `success` or `partial` (an id failed);
 * `memory_ids` lists the deleted ids and `deleted_count` / `succeeded`
 * count them, `failed` counts the `error` rows. Of the context echo,
 * `forget` sends `context_id` and `context_name` only: from memory-cloud
 * v0.209.0 (#3224) the context the deleted memories lived in, and `null`
 * when they lived in several (read each row's own pair then); with nothing
 * deleted, the call's context. `help` (v0.208.0+, #3216) names
 * `restore_memory` when something was deleted. `context_mismatch`
 * (v0.211.0+) is on the rows only, never at the top level.
 */
export interface ForgetBatchResult extends ContextEcho {
  /** @default "success" */
  status?: string;
  deleted_count: number;
  /** @default [] */
  memory_ids?: string[];
  results: ForgetIdResult[];
  count: number;
  succeeded: number;
  skipped: number;
  failed: number;
  /** How to bring a deleted memory back (v0.208.0+); absent when nothing was deleted. */
  help?: string | null;
  session_id?: string | null;
}

/**
 * Reply of the `restore_memory` MCP tool (memory-cloud v0.208.0+,
 * memory-cloud#3216), from `KaguraClient.restoreMemory`.
 *
 * `restored` is `true` when the memory came back and `false` when it was
 * not deleted (nothing changed): a normal reply, not an error. `version` is
 * the memory's version after the call and `embedding_status` its
 * embedding state (`pending` until a restored memory is re-embedded, which
 * is when `recall` finds it again). `edges_restored` is always `false`: the
 * graph edges the delete removed stay removed, and `note` says what that
 * means for `supersedes` links; on a restore `help` names the
 * `createEdge` call that relinks them. `session_id` comes with a session.
 * Of the context echo, `restore_memory` sends `context_id` and
 * `context_name` only: the context the memory lives in. Keys a newer
 * server adds pass through.
 */
export interface RestoreMemoryResult extends ContextEcho {
  /** @default "success" */
  status?: string;
  restored: boolean;
  memory_id: string;
  version: number;
  embedding_status: string;
  /** Always `false` on memory-cloud 0.208.0 – 0.211.0. @default false */
  edges_restored?: boolean;
  note: string;
  help?: string | null;
  session_id?: string | null;
}

/**
 * Reply of the `describe_tools` MCP tool (memory-cloud v0.93.0+, #1849),
 * from `KaguraClient.describeTools`.
 *
 * Without `names`: `tools` lists the tools this MCP URL's `tools/list` left
 * out, one `{name, title, summary}` object each, and `listed` the names it
 * shows. With `names`: `definitions` holds those tools' complete
 * definitions (`inputSchema`, annotations) and `unknown` the names the
 * server does not know. `url` says which URL query lists more
 * (`?profile=full`, `?add_tools=a,b`, `?tools=a,b`); `url_error` is the
 * message `tools/list` fails with when the URL's selection is broken. Keys
 * a newer server adds pass through.
 *
 * On a URL with `?strict=1` (memory-cloud v0.229.0+, memory-cloud#3363) an
 * unlisted tool can be neither called nor described: the reply carries
 * `strict: true` (read through the index signature), `tools` is empty, `url`
 * holds a `note` instead of the queries, and an unlisted name is `unknown`.
 */
export interface ToolDescriptions {
  /** @default "success" */
  status?: string;
  /** @default [] */
  tools?: Record<string, unknown>[];
  count?: number | null;
  /** @default [] */
  listed?: string[];
  /** @default [] */
  definitions?: Record<string, unknown>[];
  /** @default [] */
  unknown?: string[];
  /** @default {} */
  url?: Record<string, unknown>;
  url_error?: string | null;
  hint?: string | null;
  [key: string]: unknown;
}

/** One manual section from `guide`: its `topic` key and static `text`. */
export interface GuideTopic {
  topic: string;
  text: string;
}

/**
 * Reply of the `guide` MCP tool (memory-cloud v0.93.0+, #1850), from
 * `KaguraClient.guide`.
 *
 * `topics` holds the sections asked for, in request order (a tool name
 * expands to all of its sections); names the server does not know are in
 * `unknown`, not thrown.
 */
export interface GuideResponse {
  /** @default "success" */
  status?: string;
  topics: GuideTopic[];
  /** @default [] */
  unknown?: string[];
  hint?: string | null;
}

/**
 * One event of a memory's revision log (memory-cloud v0.113.0+, #2043).
 *
 * `kind` is `created`, `updated`, `forgotten` or `restored`; `version` is
 * the version after the event. `changed_fields` lists what an `updated`
 * event changed (empty otherwise, and when the caller may not read the
 * versions around it). `writer` is `api`, `rollback`, `erasure`
 * (v0.123.0+, #2244) or `sleep` (v0.213.0+, #3245: Sleep's lane picker
 * changed the memory's type or put it back, or the user's yes to one of
 * Sleep's questions given outside the web UI did). `by_you` says the caller
 * or a linked account wrote it; `agent_id` / `session_id` show on the
 * caller's own events only. The value sets are plain `string`.
 */
export interface MemoryRevision {
  version: number;
  kind: string;
  at: string;
  /** @default [] */
  changed_fields?: string[];
  writer: string;
  by_you: boolean;
  agent_id?: string | null;
  session_id?: string | null;
}

/**
 * Reply of the `list_revisions` MCP tool (memory-cloud v0.113.0+, #2043),
 * from `KaguraClient.listRevisions`.
 *
 * One page of a memory's revision log, newest first; page on with
 * `cursor: next_cursor` while `has_more`. `truncated` reports a `maxChars`
 * cut. Connector re-indexes write no events, nor does Sleep maintenance
 * except its lane picker (`writer` `sleep`, v0.213.0+, which a yes to one of
 * Sleep's questions given outside the web UI also gets).
 */
export interface RevisionsPage extends ContextEcho {
  /** @default "success" */
  status?: string;
  memory_id: string;
  current_version: number;
  revisions: MemoryRevision[];
  count?: number | null;
  has_more: boolean;
  next_cursor?: string | null;
  /** @default false */
  truncated?: boolean;
}

/**
 * One planned memory of `rollback_session`.
 *
 * `kind` is what the session did (`created` / `updated` / `forgotten`);
 * `action` is `forget`, `restore`, `unforget` or `skip` with a `cause`
 * (`modified_since`, `merged_by_sleep`, `deleted_by_other`,
 * `resource_row`, `not_permitted` (v0.134.0+, #2432), `prior_erased`,
 * `already_forgotten`, and from v0.193.0 (#3091) `turn_not_private` (a
 * forgotten stored turn stays deleted: its context is no longer private or
 * has a share key) and `turn_pool_full` (the workspace's turn pool has no
 * room), …). From v0.209.0 (#3223) `action` is also `blocked`, with
 * `cause` `memory_limit`: a forgotten memory the plan's memory limit has no
 * room for stays deleted (see {@link SessionRollbackBlocked}). `fields` are
 * the fields a `restore` puts back. Plain `string` throughout; keys a newer
 * server adds pass through.
 */
export interface SessionRollbackItem {
  memory_id: string;
  kind: string;
  action: string;
  cause?: string | null;
  /** @default [] */
  fields?: string[];
  /** @default false */
  unforget?: boolean;
  [key: string]: unknown;
}

/**
 * What one `rollback_session` call reversed, skipped and failed.
 *
 * `skipped_items` are `{memory_id, kind, cause}` objects and `errors` one
 * line per failed item (with its correlation id). From memory-cloud
 * v0.209.0 (#3223) `blocked` counts the forgotten memories the plan's
 * memory limit kept deleted this call and `blocked_items` lists them as
 * `{memory_id, kind, cause: "memory_limit"}`; `blocked` is not added to
 * `totals`, since every call counts such a memory again until it fits.
 * Counters a newer server adds pass through.
 */
export interface SessionRollbackSummary {
  /** @default 0 */
  forgotten?: number;
  /** @default 0 */
  restored?: number;
  /** @default 0 */
  updated_restored?: number;
  /** @default 0 */
  skipped?: number;
  /** @default 0 */
  failed?: number;
  /** @default 0 */
  chunks_requeued?: number;
  /** @default 0 */
  points_requeued?: number;
  /** @default [] */
  skipped_items?: Record<string, unknown>[];
  /** Forgotten memories the memory limit kept deleted this call (v0.209.0+). @default 0 */
  blocked?: number;
  /** `{memory_id, kind, cause}` of each, `cause` `memory_limit` (v0.209.0+). @default [] */
  blocked_items?: Record<string, unknown>[];
  /** @default [] */
  errors?: string[];
  [key: string]: unknown;
}

/**
 * `rollback_session`'s `blocked` block (memory-cloud v0.209.0+, #3223), on
 * {@link SessionRollbackResult.blocked} and
 * `KaguraPartialSessionRollbackError.blocked`.
 *
 * Forgotten memories a rollback would bring back, but the plan's memory
 * limit has no room for, stay deleted: `count` of them, with the
 * workspace's `current` memory count and its `limit` and the `remedies`
 * (`cleanup`, `admin` and, before v0.221.0, `upgrade`, as on a memory-cap
 * refusal). `cause` is
 * `memory_limit`. Neither a skip nor a failure: their events stay
 * unhandled, so the rollback is not complete, and a call after space was
 * freed restores them. On a dry run it is a forecast from the counts
 * before the rollback. Absent when nothing was blocked. Keys a newer
 * server adds pass through.
 */
export interface SessionRollbackBlocked {
  /** `memory_limit`; a plain `string`. */
  cause: string;
  count: number;
  current?: number | null;
  limit?: number | null;
  /** @default [] */
  remedies?: string[];
  [key: string]: unknown;
}

/**
 * Reply of the `rollback_session` MCP tool (memory-cloud v0.113.0+,
 * #2044), from `KaguraClient.rollbackSession`.
 *
 * `status` is `dry_run` (`plan` counts per action, `blocked` among them
 * from memory-cloud v0.209.0, and `items` lists up to 100 planned
 * memories, `items_truncated` past that), or after a real run
 * `rolled_back` / `in_progress` (`remaining` events left: call again with
 * the same arguments), with `summary` for this call and `totals` for every
 * call of the rollback so far. From memory-cloud v0.209.0 (#3223) a real
 * run can also be `blocked`: only forgotten memories the plan's memory
 * limit has no room for are left, and calling again before space is freed
 * restores none of them (`blocked` says how many). The mode echo is
 * `session_id`, or the
 * effective `since` / `until` of a window (v0.114.0+, #2121); `until_from:
 * "unfinished_rollback"` says the `until` is an earlier call's. Plain
 * `string` statuses.
 */
export interface SessionRollbackResult extends ContextEcho {
  status: string;
  dry_run: boolean;
  session_id?: string | null;
  since?: string | null;
  until?: string | null;
  until_from?: string | null;
  /** @default 0 */
  events?: number;
  /** @default 0 */
  remaining?: number;
  rollback_id?: number | null;
  plan?: Record<string, number> | null;
  /** @default [] */
  items?: SessionRollbackItem[];
  /** @default false */
  items_truncated?: boolean;
  rollback_status?: string | null;
  summary?: SessionRollbackSummary | null;
  totals?: Record<string, unknown> | null;
  /**
   * The forgotten memories the plan's memory limit kept deleted
   * (memory-cloud v0.209.0+, #3223), on a `blocked` reply, on an
   * `in_progress` one while other work remains, and as a forecast on a dry
   * run. Absent when nothing was blocked and on an older server.
   */
  blocked?: SessionRollbackBlocked | null;
  help?: string | null;
}
