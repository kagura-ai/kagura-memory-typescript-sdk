# SDK ↔ memory-cloud Compatibility

## 0.32.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.231.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.231.0).

### What memory-cloud 0.226.0 – 0.231.0 changed for this SDK

The server source at `v0.231.0` (the MCP tool definitions and handlers, the
memory list route, the measurement service, the tool profile and call gate
modules) and its CHANGELOG from 0.226.0 were compared with this SDK. There is
no release 0.227.0. No MCP tool is new and no tool argument changed: a bare
URL still lists 22 tools and `?profile=full` 77. No REST operation is new
either; the memory list takes six more parameters and returns six more
fields. The changes this SDK acts on are covered by contract tests with
mocked transports (`test/serverV0231.test.ts`); no call was made through
this SDK to a live server for this release.

Per-surface floor: **0.231.0** `ListMemoriesOptions.createdAfter` /
`createdBefore` / `observedAfter` / `observedBefore` / `eventAfter` /
`eventBefore`, and `event_start`, `event_end`, `tags`, `context_id`,
`delivery_mode` and `measurement_count` on `MemoryListItem`; **0.230.0**
`measurement_count` on `RecallResult`, `ReferenceMemory` and `ListedMemory`.

| Server | Change | This SDK |
|---|---|---|
| 0.226.0 | MCP `remember` with observations answers `replayed: false` on a first write; 0.225.0 sent the key only as `true` ([memory-cloud#3351](https://github.com/kagura-ai/memory-cloud/issues/3351)) | `RememberResult.replayed` returns it as sent; documented: test `replayed === true`. A write without observations carries neither `measurement_ids` nor `replayed` |
| 0.226.0, 0.229.0 | the retrieval evaluation is started by hand ([memory-cloud#3349](https://github.com/kagura-ai/memory-cloud/issues/3349)), session renewal ([memory-cloud#3366](https://github.com/kagura-ai/memory-cloud/issues/3366)) and concurrent first sign-ins ([memory-cloud#3354](https://github.com/kagura-ai/memory-cloud/issues/3354)) | no change |
| 0.228.0 – 0.231.0 | operator settings, off by default: additional public hosts (`HOST_PROFILES`) and the host profile a web session records ([memory-cloud#3355](https://github.com/kagura-ai/memory-cloud/issues/3355), [memory-cloud#3374](https://github.com/kagura-ai/memory-cloud/issues/3374)), OAuth usage and refusal counters with a stored-audience report ([memory-cloud#3356](https://github.com/kagura-ai/memory-cloud/issues/3356), [memory-cloud#3361](https://github.com/kagura-ai/memory-cloud/issues/3361)) | not wrapped (server configuration, logs and an operator CLI). No additional host can be enabled in these releases |
| 0.228.0 – 0.229.0 | the MCP endpoint accepts a token whose audience names the REST API and MCP together; the server assigns it to the clients an operator lists, on a device-flow token or a refresh sent without `resource` ([memory-cloud#3360](https://github.com/kagura-ai/memory-cloud/issues/3360)) | nothing to configure: this SDK sends no `resource` on the device flow or on a refresh, so such a token is accepted on both surfaces and a refresh keeps it |
| 0.229.0 | `?strict=1` on the MCP URL: `tools/call` refuses a tool the URL's `tools/list` does not return, before its arguments are read: `permission_denied` with `error_code` `MCP-STRICT-001`. A value other than `1` or `0` fails `tools/list` (`-32602`) and refuses every call, with `url_error` ([memory-cloud#3363](https://github.com/kagura-ai/memory-cloud/issues/3363)) | `KaguraPermissionError`, `requiredRole` `null`, `details.error_code` / `details.url_error`; documented, and named in the `--tool-profile` and proxy help. No option or flag: the MCP URL's other parameters are passed on as written, and which tools installed hooks and commands may still call on such a URL is a design of its own. On a strict `google` / `microsoft` URL `describeTools` and `guide` get this refusal instead of `unknown_tool`. A server before 0.229.0 **ignores** the parameter, so the URL is not strict there |
| 0.229.0 | `describe_tools` on a strict URL: `strict: true`, an empty `tools`, a `note` in `url`, an unlisted name under `unknown` ([memory-cloud#3363](https://github.com/kagura-ai/memory-cloud/issues/3363)) | passes through `ToolDescriptions` (index signature); documented there and on `describeTools` |
| 0.229.0 | MCP `update_context` on a feed-managed context is refused for every field, `store_turns=false` included, before anything changes: `conflict` with `management_mode` ([memory-cloud#3367](https://github.com/kagura-ai/memory-cloud/issues/3367)) | plain `KaguraError` with `code` `conflict` and `details.management_mode`, as the other feed-managed refusals (0.164.0); documented on `updateContext`. An older server wrote the change |
| 0.229.0 | `bootstrap`'s tool description names `list_contexts` ([memory-cloud#3368](https://github.com/kagura-ai/memory-cloud/issues/3368)) | `getToolDefinitions` returns it as sent |
| 0.229.0 | `GET /api/v1/me/oauth/grants` returns `state` and `sources`, and `scopes` of usable tokens only ([memory-cloud#3364](https://github.com/kagura-ai/memory-cloud/issues/3364), [memory-cloud#3365](https://github.com/kagura-ai/memory-cloud/issues/3365)) | not wrapped: this SDK has no connected-apps methods (web UI account settings). A `sources` entry's `source_ref` is a value for the `sourceRef` filters |
| 0.229.0 – 0.230.0 | the consent page explains "No default" and names the real settings screen, MCP help texts say "Integrations" ([memory-cloud#3369](https://github.com/kagura-ai/memory-cloud/issues/3369), [memory-cloud#3371](https://github.com/kagura-ai/memory-cloud/issues/3371)) | web pages; a server `help` is shown as sent |
| 0.230.0 | `measurement_count` on MCP `reference`'s memory, on `recall` rows (`results` and `user_facts`, every `verbosity`) and on `list` rows: the measurements stored with the memory; absent, never `0` or `null`, when there are none or the server could not read the counts. A tool picker preset in the web UI ([memory-cloud#3372](https://github.com/kagura-ai/memory-cloud/issues/3372)) | `RecallResult.measurement_count`, `ReferenceMemory.measurement_count`, `ListedMemory.measurement_count`, all optional; `kagura-memory recall`, `reference` and `list` print it when sent. The rows of `recallNearby`, `recallUpcoming`, `loadPinned`, `explore`, `bootstrap` and `getAgentBootstrap` do not carry it, nor does the REST recall route, which this SDK does not call. The preset is not wrapped |
| 0.230.0 | resume with retained feeds on the synchronization management routes: a preview body, `offset` up to 20,020 on the diff, an audit row key; off by default ([memory-cloud#3357](https://github.com/kagura-ai/memory-cloud/issues/3357)) | not wrapped, as the other synchronization management routes |
| 0.231.0 | `created_after` / `created_before`, `observed_after` / `observed_before`, `event_after` / `event_before` on `GET /api/v1/memory/list`, lower bound inclusive and upper exclusive ([memory-cloud#3376](https://github.com/kagura-ai/memory-cloud/issues/3376)) | the six options of `listMemories`; a string is sent as given, a `Date` as its instant. A value the server does not read is HTTP 422 (`KaguraConnectionError`, `VAL-001`, `details.field`). An older server **ignores** them and returns an unfiltered page: a row without a `tags` key says so. No CLI option: `kagura-memory list` calls the MCP tool, whose `--filters` takes the same bounds |
| 0.231.0 | a row of that list adds `tags`, `context_id`, `delivery_mode`, `event_start`, `event_end` and, when positive, `measurement_count` ([memory-cloud#3376](https://github.com/kagura-ai/memory-cloud/issues/3376)) | on `MemoryListItem`, all optional (absent from an older server); the body is returned unchecked, as before |
| 0.231.0 | that list orders rows of equal time by `id` ([memory-cloud#3376](https://github.com/kagura-ai/memory-cloud/issues/3376)) | documented on `listMemories`: `offset` pages no longer repeat or skip such a row; a write or a delete between two requests can still shift a page |
| 0.231.0 | an `Authorization` header that is not valid UTF-8 is `401 invalid_request` on MCP; it was `503` ([memory-cloud#3374](https://github.com/kagura-ai/memory-cloud/issues/3374)) | `KaguraAuthError` instead of `KaguraServiceUnavailableError` |

## 0.31.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.225.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.225.0).

### What memory-cloud 0.215.0 – 0.225.0 changed for this SDK

The server source at `v0.225.0` (the MCP tool definitions and handlers, the
measurement service and routes, the memory list route, the creation-source
and headroom services) and its CHANGELOG from 0.215.0 were compared with
this SDK. Two MCP tools are new, `list_measurement_metrics` and
`list_measurements`; `remember` takes two new arguments. Two values are no
longer sent on MCP (0.221.0): `upgrade` in `remedies`, and `cleanup_url`;
both were optional here. The changes this SDK acts on are covered by contract
tests with mocked transports (`test/serverV0225.test.ts`); no call was made
through this SDK to a live server for this release.

Per-surface floor: **0.225.0** `listMeasurementMetrics`, `listMeasurements`,
`RememberOptions.observations` / `idempotencyKey`,
`RememberResult.measurement_ids` / `replayed`, `source_ref` on
`ReferenceMemory`, `ListedMemory` and `MemoryListItem`,
`ListMemoriesOptions.sourceRef`, `filters.source_ref` of `listMatching`,
`merged_observations` in `mergeContexts`' reply, and on the command line
`measure metrics`, `measure list`, `list --source-ref`,
`remember --observations` / `--idempotency-key`.

| Server | Change | This SDK |
|---|---|---|
| 0.215.0 – 0.217.1 | a plugin package, an admin API for OAuth client registration, admin user activity ([memory-cloud#3293](https://github.com/kagura-ai/memory-cloud/issues/3293), [memory-cloud#3298](https://github.com/kagura-ai/memory-cloud/issues/3298), [memory-cloud#3301](https://github.com/kagura-ai/memory-cloud/issues/3301)) | not wrapped |
| 0.218.0 | lint `content_long` on `remember`, `remember_batch` and `update_memory`: `content` is longer than the 2,000 characters keyword search indexes ([memory-cloud#3306](https://github.com/kagura-ai/memory-cloud/issues/3306)) | codes are plain strings, so it passes; documented on `RememberResult.lint` |
| 0.218.0 | keyword tokens of text without kana or kanji ([memory-cloud#3307](https://github.com/kagura-ai/memory-cloud/issues/3307)); `referral_help_url` on `/api/v1/system/info` and the referral routes ([memory-cloud#3310](https://github.com/kagura-ai/memory-cloud/issues/3310)) | no change; the URL is on the returned `ServerInfo` object, untyped; the routes are not wrapped |
| 0.219.0 – 0.220.0 | consent to notices in AI tools is per wording ([memory-cloud#3322](https://github.com/kagura-ai/memory-cloud/issues/3322)), web UI changes ([memory-cloud#3324](https://github.com/kagura-ai/memory-cloud/issues/3324), [memory-cloud#3326](https://github.com/kagura-ai/memory-cloud/issues/3326)) | no change: `bootstrap`'s `notices` reads as before |
| 0.221.0 | no MCP reply suggests a purchase: `remedies` (`plan_headroom`, a memory-limit refusal, a rollback's `blocked`) no longer holds `upgrade`, `required_plan` stays; `capacity_locked` and `get_usage`'s `capacity_lock` come without `cleanup_url`, which REST still sends ([memory-cloud#3328](https://github.com/kagura-ai/memory-cloud/issues/3328)) | `remedies` are plain strings; `KaguraCapacityLockedError.cleanupUrl` is `null` on MCP and `CapacityLock.cleanup_url` is absent, so use `help`; documented on each |
| 0.222.0 | another alias of `?profile=google` ([memory-cloud#3335](https://github.com/kagura-ai/memory-cloud/issues/3335)) | a profile name is passed on as given; the help texts no longer say the server knows only four |
| 0.223.0 – 0.224.0 | API-key page fixes ([memory-cloud#3338](https://github.com/kagura-ai/memory-cloud/issues/3338)), the retrieval evaluation ([memory-cloud#3341](https://github.com/kagura-ai/memory-cloud/issues/3341)) | not wrapped; no change |
| 0.225.0 | MCP tools `list_measurement_metrics` and `list_measurements` (77 tools under `?profile=full`; `core` stays 22) ([memory-cloud#3344](https://github.com/kagura-ai/memory-cloud/issues/3344)) | `listMeasurementMetrics`, `listMeasurements`, `kagura-memory measure metrics` / `measure list`. A server without the tools answers `unknown_tool` (`KaguraError`). Neither tool is in `core`, but `tools/call` does not read the view |
| 0.225.0 | REST twins `GET /api/v1/contexts/{context_id}/measurements/metrics` and `…/measurements` ([memory-cloud#3344](https://github.com/kagura-ai/memory-cloud/issues/3344)) | not wrapped: the whole measurement lane goes through MCP here, and the rows, order and cursors are the same. On MCP a `limit` outside 1-100 is clamped where REST answers 422 |
| 0.225.0 | `start` and `end` of both surfaces, and `measured_at`, are ISO 8601 only, naive read as UTC ([memory-cloud#3344](https://github.com/kagura-ai/memory-cloud/issues/3344)) | a string is sent as given, a `Date` as its instant; anything else is the server's `validation_error` |
| 0.225.0 | `record_measurement` and `recall_series` answer `validation_error` for a metric or unit with characters that cannot be stored ([memory-cloud#3344](https://github.com/kagura-ai/memory-cloud/issues/3344)) | `KaguraError` with that `code` |
| 0.225.0 | `remember` takes `observations` (1-50) and `idempotency_key`, each only with the other; the reply adds `measurement_ids`, and `replayed: true` on a repeat; observations without `measured_at` keep the order sent; error `idempotency_key_reused` (REST 409 `RES-002`) ([memory-cloud#3345](https://github.com/kagura-ai/memory-cloud/issues/3345)) | `RememberOptions.observations` / `idempotencyKey`, `RememberResult.measurement_ids` / `replayed`; the error is a `KaguraError` with that `code`. An older server refuses the arguments (`invalid_argument`, from 0.82.0) or, before 0.82.0, stores the memory without the observations |
| 0.225.0 | a `remember_batch` item with `observations` or `idempotency_key` fails with `invalid_argument` ([memory-cloud#3345](https://github.com/kagura-ai/memory-cloud/issues/3345)) | documented on `RememberBatchItem`; the item's row says so |
| 0.225.0 | `tags` / `tags_match` on both measurement lists, `memory_id` on an observation row; an observation of a memory the caller cannot read now is left out, of `recall_series` too ([memory-cloud#3345](https://github.com/kagura-ai/memory-cloud/issues/3345)) | `tags` / `tagsMatch`, `MeasurementObservation.memory_id` (`null` when there is none); `recallSeries` is unchanged |
| 0.225.0 | `merge_contexts` copies the measurements too and counts them in `merged_observations`; idempotency keys are not copied ([memory-cloud#3345](https://github.com/kagura-ai/memory-cloud/issues/3345)) | `mergeContexts` returns the reply as sent (untyped), so the key is there; documented |
| 0.225.0 | `source_ref` on `reference`'s memory, on `list` rows, on `GET /api/v1/memory/list` rows and on the REST `PATCH` reply: `msrc_` and 22 characters, or `unknown`; a `source_ref` filter on `list`, on that route and on both measurement lists; `recall` refuses it (`validation_error`) ([memory-cloud#3346](https://github.com/kagura-ai/memory-cloud/issues/3346)) | `source_ref` on `ReferenceMemory`, `ListedMemory`, `MemoryListItem`; `sourceRef` on `listMemories` and the two lists, `filters.source_ref` on `listMatching`, `kagura-memory list --source-ref`. `updateMemory` calls the MCP tool, whose reply has no `source_ref`; the `PATCH` route is not wrapped. An older server refuses the filter on `list` (`validation_error`) but **ignores** it on `listMemories`, which then returns an unfiltered page |

## 0.30.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.214.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.214.0).

### What memory-cloud 0.212.0 – 0.214.0 changed for this SDK

The server source at `v0.214.0` (the MCP tool definitions and handlers,
the recall projection, the origin lookup, the Sleep report and rollback
handlers, the operation-history and system-info routes) and its CHANGELOG
from 0.212.0 were compared with this SDK. One MCP tool is new,
`lane_questions` (experimental); no argument or enum of an existing tool
changed, nothing is removed and no reply loses a field, so the change is
additive. The changes this SDK acts on are covered by contract tests with
mocked transports (`test/serverV0214.test.ts`); no call was made through
this SDK to a live server for this release.

Per-surface floor: **0.212.0** `"<N>d"` in `changesSince` and
`kagura-memory changes`, `RecallResponse.user_facts_truncated`,
`SearchConfig.user_facts_lane_rows` / `user_facts_lane_chars`,
`ContextStats.user_facts_lane`, `ServerFeatures.sleep_experimental_jobs`,
`details.argument` / `details.example`; **0.213.0**
`BootstrapResponse.questions`, `SleepReportDetail.withheld`, the `lane_*` and
`bundles_*` counters of `RollbackSummary`, `RecallResponse.topic_bundles`,
`SearchConfig.sleep_jobs`, `ContextStats.topic_bundles` /
`topic_bundles_stale`, the operation-history target type `workspace` and
`OperationHistoryPage.offers_daily_limit_resets`; **0.214.0**
`RecallResult.origin`, `ReferenceMemory.origin`.

| Server | Change | This SDK |
|---|---|---|
| 0.212.0 | `changes_since` takes `'<N>d'` (`0d` to `999d`) for `since` and `until`, as `bootstrap` does for `since`; a later page keeps the first page's window ([memory-cloud#3246](https://github.com/kagura-ai/memory-cloud/issues/3246)) | sent as given by `changesSince` and `kagura-memory changes`; documented on `ChangesSinceOptions`, in the command's help and in the README. `rollbackSession` still takes ISO 8601 only |
| 0.212.0 | a refused argument is named in the error envelope: `argument`, and for a malformed time `example`; out-of-range dates answer `validation_error` ([memory-cloud#3246](https://github.com/kagura-ai/memory-cloud/issues/3246)) | in `KaguraError.details`, documented there, on `changesSince` and on `bootstrap`; no getter |
| 0.212.0 | the user facts lane takes a row cap (1–20) and a character cap per context: `user_facts` can hold more than two rows, `user_facts_truncated` says `max_chars` dropped some, `get_context_info` carries `search_config.user_facts_lane_rows` / `user_facts_lane_chars` and `stats.user_facts_lane` ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | `RecallResponse.user_facts_truncated`, `SearchConfig.user_facts_lane_rows` / `user_facts_lane_chars`, `ContextStats.user_facts_lane` (`UserFactsLaneStats`), all optional; the texts that said "up to two" are corrected. `updateSearchConfig` has no such option: the MCP tool takes none |
| 0.212.0 | `/api/v1/system/info` adds `features.sleep_experimental_jobs` ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | `ServerFeatures.sleep_experimental_jobs` (optional) |
| 0.212.0 | sign-in bot check on the password and email forms ([memory-cloud#3243](https://github.com/kagura-ai/memory-cloud/issues/3243)); wording of `confidence.rationale` ([memory-cloud#3240](https://github.com/kagura-ai/memory-cloud/issues/3240)) | not wrapped (web forms; this SDK signs in with the device flow); no change (a string) |
| 0.213.0 | experimental Sleep jobs, off by default ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)): `bootstrap` can carry `questions {provenance, items: [{memory_id, question, about, expires_at}]}` after `notices`; `?notices=off` turns them off too | `BootstrapResponse.questions` (`SleepQuestions`, `SleepQuestion`), read fail-open as `notices` is and printed by `kagura-memory bootstrap` only when sent; the `--notices off` help texts name them |
| 0.213.0 | MCP tool `lane_questions` (75 tools under `?profile=full`; `core` stays 22) and guide topic of the same name ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | not wrapped (experimental); `callRawTool` reaches it |
| 0.213.0 | `get_sleep_report` adds `withheld {lane_select_actions, reason, help}` when the credential is not the person's own, and leaves the lane picker's actions out of `actions` and `action_count` ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | `SleepReportDetail.withheld` (`SleepReportWithheld`), which `getSleepReport` used to drop; read fail-open; `kagura-memory sleep report` prints it only when sent |
| 0.213.0 | `rollback_summary` adds `lane_picks_reversed`, `lane_picks_kept`, `lane_evictions_kept`, `lane_questions_withdrawn`, `lane_questions_kept`, `lane_answers_kept`, `bundles_reverted`, `bundles_kept`, each only when used; a run with lane picker actions is refused (`permission_denied`, `reason` `own_credential_required`) on another credential than the person's own ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | optional on `RollbackSummary`, so on `KaguraPartialRollbackError.summary` too; `kagura-memory sleep rollback` prints them only when sent, an unreadable one as `null`; the refusal is documented on `rollbackSleepRun` (`KaguraPermissionError`) |
| 0.213.0 | new action types `lane_pick`, `lane_evict`, `lane_ask`, `bundle_write`, `bundle_drop`; revision `writer` `sleep` ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | plain strings, pass through; documented on `SleepAction` and `MemoryRevision` |
| 0.213.0 | `recall` can carry `topic_bundles` (experimental); `get_context_info` carries `search_config.sleep_jobs`, `stats.topic_bundles`, `stats.topic_bundles_stale` ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | `RecallResponse.topic_bundles` (`TopicBundle`, `TopicBundleItem`), `SearchConfig.sleep_jobs`, `ContextStats.topic_bundles` / `topic_bundles_stale`, all optional |
| 0.213.0 | REST: lane questions, lane decisions and topic bundles of a context, and the search-config fields for the caps and the job switches ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | not wrapped (web UI) |
| 0.213.0 | while a Sleep run holds lane picks, a change of a context's visibility or of an agent binding can answer `conflict` ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | plain `KaguraError` with `code` `conflict`; the call can be repeated |
| 0.213.0 | daily creation limit resets, while they apply to the workspace (the deployment offers them for its plan, for a limited time after the owner registered): the `memories_per_day` refusal adds `resets_left` (can be 0) and `reset_hint`, and its `limit` (and `plan_headroom`'s) includes the resets used today; operation history adds `target_type` `workspace`, operation `workspace.daily_limit_reset` and `offers_daily_limit_resets` ([memory-cloud#3260](https://github.com/kagura-ai/memory-cloud/issues/3260)) | the two keys are in `KaguraQuotaError.details`; `"workspace"` is a known `OperationHistoryTargetType` (an older server refuses it with a 422) and `OperationHistoryPage.offers_daily_limit_resets` is optional; the reset routes are not wrapped |
| 0.213.0 | disconnecting one OAuth app, deployment-defined OAuth clients ([memory-cloud#3262](https://github.com/kagura-ai/memory-cloud/issues/3262)); field `filters` on public search and public reads limited to published fields ([memory-cloud#3261](https://github.com/kagura-ai/memory-cloud/issues/3261)); `claude_directory_url` and `connect_help_url` on `/api/v1/system/info` ([memory-cloud#3256](https://github.com/kagura-ai/memory-cloud/issues/3256)); choosing the phases of an admin's Sleep run ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | not wrapped; the two URLs are on the returned `ServerInfo` object, untyped |
| 0.213.1 – 0.213.2 | fixes to public search, public `explore` and the search settings page ([memory-cloud#3245](https://github.com/kagura-ai/memory-cloud/issues/3245)) | no change |
| 0.214.0 | `origin` on MCP `recall` rows (`user_facts` included), on `reference`'s memory and on `get_agent_bootstrap`'s recall rows: `connector`, `turns`, `agent`, `member`, `unknown` or `sleep`; absent on the caller's own manual write ([memory-cloud#3288](https://github.com/kagura-ai/memory-cloud/issues/3288)) | `RecallResult.origin` and `ReferenceMemory.origin`, `string` so a newer value passes; agent bootstrap rows are untyped and carry it as sent; the REST memory routes do not |
| 0.214.0 | web UI changes ([memory-cloud#3280](https://github.com/kagura-ai/memory-cloud/issues/3280), [memory-cloud#3284](https://github.com/kagura-ai/memory-cloud/issues/3284), [memory-cloud#3286](https://github.com/kagura-ai/memory-cloud/issues/3286)) | no change |

A row without `origin` is the caller's own manual write only on a server
from 0.214.0: an older one sends it on no row. Every other field above is
absent from an older server, and nothing in this SDK depends on one.

## 0.29.1

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.211.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.211.0).

A client-side change; nothing changes on the server side and no floor moves. `resource ingest`, `ingest-batch` and `import`, and `secret put`, `rotate` and `grant` say on stderr, in one line before anything is sent, when the account they run under is the `api_key` of a `.kagura.json` in the current directory. See the 0.29.1 entry of the [changelog](../CHANGELOG.md).

## 0.29.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.211.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.211.0).

### What memory-cloud 0.211.0 changed for this SDK

The server source at `v0.211.0` (the `forget` and `update_memory`
handlers, the memory service's history event, the tool definitions and
the recall guide) and its CHANGELOG entry were compared with this SDK. No
tool is added or removed and no reply loses a field, but one change is
not additive: on an in-place `update_memory` the existing `context_*`
fields now name the edited memory's own context, which can differ from
the call's, and its name and flags can be `null`. Code that read them as
the call's context needs checking. The changes this SDK acts on are covered by contract tests with
mocked transports (`test/serverV0211.test.ts`); no call was made through
this SDK to a live server for this release.

Per-surface floor: **0.211.0** `ForgetIdResult.context_mismatch`,
`ForgetResult.context_mismatch` (`ForgetContextMismatch`), and the
edited memory's own context in the `context_*` fields of an in-place
`UpdateMemoryResult`.

| Server | Change | This SDK |
|---|---|---|
| 0.211.0 | a `forget` by id that deleted a memory from another context than the call's carries `context_mismatch {call_context_id, call_context_name}`: single form next to `context_name`, `memory_ids` form on each such deleted row, never on a skipped row or at the top level; `forget`'s `context_id` description says it does not filter `memory_id` / `memory_ids` ([memory-cloud#3235](https://github.com/kagura-ai/memory-cloud/issues/3235)) | `ForgetContextMismatch` on `ForgetIdResult.context_mismatch` (read fail-open, since the delete has committed: a value of another shape never fails the reply and the CLI prints it as `null`; extra keys kept) and on the new `ForgetResult` (the single form, returned unchecked); documented on `forget`, `ForgetOptions.contextId` and `ForgetByIdsOptions.contextId`; `kagura-memory forget` prints the reply as before and one note on stderr when a memory was deleted from another context |
| 0.211.0 | `update_memory` with `memory_id`: the reply's `context_id`, `context_name`, `context_display_name`, `context_is_private` and `context_is_locked` name the edited memory's own context; when its name cannot be read after the commit, `context_id` stays and the rest are `null`; the `external_id` upsert keeps the call's context ([memory-cloud#3237](https://github.com/kagura-ai/memory-cloud/issues/3237)) | `UpdateMemoryResult` extends `ContextEcho` (still returned unchecked); documented on `updateMemory`, `UpdateMemoryResult` and `ContextEcho`; `update-memory` prints the reply as sent |
| 0.211.0 | the history event of a by-id `forget` is recorded under the deleted memory's own workspace and context ([memory-cloud#3236](https://github.com/kagura-ai/memory-cloud/issues/3236)) | no change (server side; `changesSince` reads the rows as before) |
| 0.211.0 | the recall guide says `also_current` leaves out an id the row already names in `supersede_candidate`, `target_superseded_by`, `contradicts` or `folded`; a folded version is not superseded and how to retire it; equal scores do not say which row is current; a row with `target_superseded_by` is compared by date with the row it names ([memory-cloud#3234](https://github.com/kagura-ai/memory-cloud/issues/3234)) | documented on `RecallAlsoCurrent`, `RecallResult.folded`, `SupersedeCandidate.target_superseded_by` and in the README |

A server before 0.211.0 sends no `context_mismatch` and names the call's
context on an in-place `update_memory`; nothing in this SDK depends on
either.

The client-side changes of this release are not tied to a server version:
`resource ingest`, `ingest-batch` and `import`, and `secret put`,
`rotate` and `grant` take `--mcp-url` and stop before sending a value
typed for the call to a server only a current-directory `.kagura.json`
names; `forget({ memoryIds })`, `restoreMemory` and
`AgentsClient.bootstrap` refuse an id padded with whitespace, as the
Python SDK does. See the changelog.

## 0.28.1

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.210.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.210.0; [#184](https://github.com/kagura-ai/kagura-memory-typescript-sdk/pull/184)).

A client-side fix; nothing changes on the server side and no floor moves. Each credential is sent only to a URL from its own source: `KAGURA_API_KEY` to `--mcp-url`, else `KAGURA_MCP_URL`, else the default; an OAuth profile to its stored URL; a `.kagura.json` `api_key` to that same file's `mcp_url`. A `.kagura.json` `mcp_url` is not used for a credential that did not come from that file. See the 0.28.1 entry of the [changelog](../CHANGELOG.md).

## 0.28.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.210.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.210.0; [#181](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/181)).

### What memory-cloud 0.203.0 – 0.210.0 changed for this SDK

The server source at `v0.210.0` (the MCP tool definitions and handlers,
the restore and session-rollback services, the change log lane) and its
CHANGELOG from 0.203.0 were compared with this SDK. One MCP tool is new,
`restore_memory`, and the `core` profile lists 22 tools instead of 21.
Nothing is removed and no reply loses a field, so the change is additive.
The changes this SDK acts on are covered by contract tests with mocked
transports (`test/serverV0210.test.ts`); no call was made through this SDK
to a live server for this release.

Per-surface floor: **0.161.0** `bootstrap --notices off`; **0.207.0**
`SupersedeCandidate.target_superseded_by` / `already_current`,
`ListContextsResponse.matched`; **0.208.0** `KaguraClient.restoreMemory`,
`kagura-memory restore`, `RecallResult.also_current`, `ForgetBatchResult.help`,
the `restored` kind outside `sessionId` / `byMe`; **0.209.0**
`SessionRollbackResult.blocked`, `KaguraPartialSessionRollbackError.blocked`,
`SessionRollbackSummary.blocked` / `blocked_items`, `ForgetIdResult.context_id`
/ `context_name`, `RecallAlsoCurrent.dates` / `own_date`.

| Server | Change | This SDK |
|---|---|---|
| 0.203.0 | passkey as the second sign-in step (`POST /api/v1/auth/passkeys/mfa/options`, `…/verify`, `mfa_methods` on the password sign-in reply); every action readable in `GET /api/v1/admin/audit-logs` ([memory-cloud#3162](https://github.com/kagura-ai/memory-cloud/issues/3162), [#3163](https://github.com/kagura-ai/memory-cloud/issues/3163)) | not wrapped |
| 0.203.0 | one `mcp_tool_error` log line per MCP tool error ([memory-cloud#3172](https://github.com/kagura-ai/memory-cloud/issues/3172)) | no change (server log only) |
| 0.204.0 | second step required for password accounts, password sign-in switch, sign-in records (`GET /api/v1/me/sign-ins`), access events (`GET /api/v1/workspaces/{id}/access-events`, `GET /api/v1/admin/access-events`), audit export (`GET /api/v1/audit/export`), retention and append-only audit trails ([memory-cloud#3162](https://github.com/kagura-ai/memory-cloud/issues/3162) – [#3166](https://github.com/kagura-ai/memory-cloud/issues/3166)) | not wrapped (admin, audit, sign-in and passkey routes) |
| 0.204.0 | `/api/v1/system/info` adds `features.require_mfa_for_password` and `features.password_login`; `/api/v1/auth/me` adds `mfa_enrolment_required`, `mfa_enforced`, `mfa_password_removal_allowed` | `ServerFeatures` passes them through untyped (its index signature); `auth/me` not wrapped |
| 0.205.0 – 0.206.0 | MCP calls no longer hold two pooled connections; concurrent first recalls on a new context no longer fail; erasure and admin-write fixes ([memory-cloud#3190](https://github.com/kagura-ai/memory-cloud/issues/3190), [#3197](https://github.com/kagura-ai/memory-cloud/issues/3197)) | no change (replies unchanged) |
| 0.207.0 | `remember(supersedes=…)` lists the memories still current for the replaced fact as `supersede_sibling` lint entries ([memory-cloud#3210](https://github.com/kagura-ai/memory-cloud/issues/3210)) | pass through (documented on `RememberResult.lint`) |
| 0.207.0 | `supersede_candidate` on `recall` / `reference` carries `target_superseded_by` or `already_current` ([memory-cloud#3210](https://github.com/kagura-ai/memory-cloud/issues/3210)) | `SupersedeCandidate.target_superseded_by` / `already_current` (optional) |
| 0.207.0 | `update_memory(accept_supersede_candidate=true)` refuses `target_superseded` (`target_superseded_by` / `already_current`) and the retryable `supersede_target_busy` (REST 409) ([memory-cloud#3210](https://github.com/kagura-ai/memory-cloud/issues/3210)) | plain `KaguraError` with `code`, the fields in `details`, `retryable` read from the envelope; documented on `updateMemory` |
| 0.207.0 | `list_contexts(name_contains=…)` returns `matched` ([memory-cloud#3211](https://github.com/kagura-ai/memory-cloud/issues/3211)) | `ListContextsResponse.matched` (optional) |
| 0.207.0 | `recall(order="date")` sorts by the full time of day; the guide says `score` is the value before re-ranking ([memory-cloud#3212](https://github.com/kagura-ai/memory-cloud/issues/3212), [#3211](https://github.com/kagura-ai/memory-cloud/issues/3211)) | no change (rows are returned in the server's order) |
| 0.208.0 | MCP `restore_memory(memory_id, context_id?)` in the `core` profile (22 tools), and `POST /api/v1/memory/{memory_id}/restore`; refusals `memory_not_found`, `not_restorable` (`reason`), `quota_exceeded` ([memory-cloud#3216](https://github.com/kagura-ai/memory-cloud/issues/3216)) | `KaguraClient.restoreMemory` → `RestoreMemoryResult`; `kagura-memory restore MEMORY_ID` (below); the REST twin is not wrapped |
| 0.208.0 | `forget` replies that deleted something carry `help` naming `restore_memory` ([memory-cloud#3216](https://github.com/kagura-ai/memory-cloud/issues/3216)) | `ForgetBatchResult.help`; the single form passes it through |
| 0.208.0 | `changes_since` lists `restored` (a `restore_memory` or `rollback_session` un-forget) without `session_id` / `by_me` too ([memory-cloud#3216](https://github.com/kagura-ai/memory-cloud/issues/3216)) | sent as given; documented on `ChangesSinceOptions.kinds`, `ChangeEvent` and `kagura-memory changes --kinds` |
| 0.208.0 | `recall` rows carry `also_current` when one fact has two current versions ([memory-cloud#3217](https://github.com/kagura-ai/memory-cloud/issues/3217)) | `RecallResult.also_current` (`RecallAlsoCurrent`, optional) |
| 0.208.0 | `details.event_phrase` resolves Japanese relative dates; write hints `observed_at_no_offset` and `supersedes_shorter` ([memory-cloud#3213](https://github.com/kagura-ai/memory-cloud/issues/3213), [#3218](https://github.com/kagura-ai/memory-cloud/issues/3218)) | `details` and `observedAt` are sent as given; documented on `RememberResult.lint` |
| 0.209.0 | `also_current` adds `dates` and `own_date` ([memory-cloud#3228](https://github.com/kagura-ai/memory-cloud/issues/3228)); `event_unresolved` lint entry ([memory-cloud#3229](https://github.com/kagura-ai/memory-cloud/issues/3229)) | `RecallAlsoCurrent.dates` / `own_date` (optional); lint documented |
| 0.209.0 | `forget` names the deleted memory's own context; a `memory_ids` row carries `context_id` / `context_name`, and the top-level pair is `null` over several contexts ([memory-cloud#3224](https://github.com/kagura-ai/memory-cloud/issues/3224)) | `ForgetIdResult.context_id` / `context_name` (optional); documented on `forget` and `ForgetBatchResult` |
| 0.209.0 | `rollback_session` keeps a forgotten memory the plan's memory limit has no room for deleted: status `blocked`, block `blocked {cause, count, current, limit, remedies}`, `plan.blocked`, item action `blocked`, `summary.blocked` / `blocked_items` ([memory-cloud#3223](https://github.com/kagura-ai/memory-cloud/issues/3223)) | `SessionRollbackBlocked` on `SessionRollbackResult.blocked` and `KaguraPartialSessionRollbackError.blocked`; `SessionRollbackSummary.blocked` / `blocked_items` |
| 0.210.0 | dynamic client registration accepts Cursor's native callback; token endpoint logs name why a request failed ([memory-cloud#3207](https://github.com/kagura-ai/memory-cloud/issues/3207), [#3208](https://github.com/kagura-ai/memory-cloud/issues/3208)) | not wrapped (this SDK signs in with the device flow) |

`restoreMemory` never fills `contextId` from a default: `forget` deletes by
id in whichever context the memory is, so the memory is restored where it
lives, and a given `contextId` only narrows the search (the server does not
apply the connection's `?context=` either). `restored: false` (the memory
was not deleted) is a normal reply. `not_restorable` is a plain
`KaguraError` with `details.reason` (`merged_by_sleep`, `resource_row`,
`author_erased`, `rolled_back`, `replaced`, `turn_not_private`,
`not_forgotten`), the memory cap a `KaguraQuotaError`; no error class is
new. A server before 0.208.0 answers `unknown_tool`. `kagura-memory restore
MEMORY_ID [--context-id ID]` prints the `RestoreMemoryResult` and reports
errors as `forget` does; it never reads `.kagura.json`'s `context_id`.

`rollbackSession`: loop only while `status` is `in_progress`. `blocked`
means only forgotten memories the memory limit has no room for are left;
calling again first restores none of them, so free space first (see
`blocked.remedies`: `cleanup`, then `upgrade` where billing offers one or
`admin` where it does not), then make the same call. A server before 0.209.0 never sends `blocked`.

`kagura-memory bootstrap --notices off` (the Python CLI's python-sdk#349)
puts `?notices=off` on the MCP URL of that one call, whichever credential
source resolved it, and stores it nowhere; any other value is a usage
error (exit 2). A server before 0.161.0 ignores the parameter.

## 0.27.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.202.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.202.0; [#178](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/178)).

Per-surface floor: **0.202.0** `RecallOptions.verbosity: "minimal"`,
`recall --verbosity minimal`, `RecallOptions.maxChars` /
`recall --max-chars` under 10,000.

| Server | Change | This SDK |
|---|---|---|
| 0.202.0 | MCP `recall` takes `verbosity="minimal"`: compact rows without `score` / `importance` / `created_at` / `updated_at`, `confidence` as `{level}` only, no `context_*` / `related_tags` / `hint`, `user_facts` rows without content ([memory-cloud#3155](https://github.com/kagura-ai/memory-cloud/issues/3155)) | `RecallVerbosity` `"minimal"`; `RecallResult.importance` / `score` and `RecallConfidence.result_count` / `rationale` optional; `recall --verbosity minimal` |
| 0.202.0 | MCP `recall` `max_chars` takes 2,000–100,000 (the other budgeted tools keep 10,000; `bootstrap`'s index format has its own 2,000 floor); `verbosity="full"` under 10,000, asked for or the deployment default, is a `validation_error` ([memory-cloud#3155](https://github.com/kagura-ai/memory-cloud/issues/3155)) | `recall` `maxChars` checked against 2,000–100,000, explicit `verbosity: "full"` under 10,000 refused before any request; the other budgeted methods keep 10,000 (`bootstrap` has its own 2,000 floor); `recall --max-chars` 2000–100000 |
| 0.202.0 | at a small `max_chars` the recall reply drops `related_tags`, `hint`, `explore_hints`, `user_facts` (in that order) and keeps the top row ([memory-cloud#3155](https://github.com/kagura-ai/memory-cloud/issues/3155)) | pass through (documented on `RecallResponse`) |

A server before 0.202.0 refuses `verbosity="minimal"` and a `max_chars`
under 10,000 with `validation_error`, which `recall()` and the CLI never
retry without; `kagura-memory recall` then prints
`note: --verbosity minimal needs memory-cloud 0.202.0+.` and/or
`note: --max-chars under 10000 needs memory-cloud 0.202.0+, and --verbosity
compact or minimal where the server's default verbosity is full.` on stderr
(the refusal is read from its code alone, so the budget note also covers a
0.202.0+ deployment whose default verbosity is full). A server from 0.82.0
before 0.108.0 lists `verbosity` as unknown; the CLI's retry note then names
0.202.0 as `--verbosity minimal`'s floor.

## 0.26.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.200.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.200.0; [#175](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/175)).

Per-surface floor: **0.200.0** `RecallOptions.semanticWeight` /
`bm25Weight`, `recall --semantic-weight` / `--bm25-weight`,
`RecallResponse.hybrid_weights`, `ServerFeatures.user_fact_mark`
/ `store_turns` / `content_chunks`.

| Server | Change | This SDK |
|---|---|---|
| 0.200.0 | MCP `recall` takes `semantic_weight` / `bm25_weight` (both or neither, 0–1, sum 1 within 1e-6, hybrid only; `invalid_argument` otherwise) and answers `hybrid_weights` when given ([memory-cloud#3149](https://github.com/kagura-ai/memory-cloud/issues/3149)) | `RecallOptions.semanticWeight` / `bm25Weight`, checked before any request; `RecallHybridWeights`; `recall --semantic-weight` / `--bm25-weight` (below) |
| 0.200.0 | REST `POST /api/v1/memory/recall`, `POST /api/v1/share/recall`, `POST /api/v1/public/{context_id}/search` and public MCP `recall` take the same weights (REST: `422 VAL-001`) ([memory-cloud#3149](https://github.com/kagura-ai/memory-cloud/issues/3149)) | not wrapped |
| 0.200.0 | `/api/v1/system/info` adds `features.user_fact_mark`, `features.store_turns`, `features.content_chunks` ([memory-cloud#3147](https://github.com/kagura-ai/memory-cloud/issues/3147)) | `ServerFeatures` (default `false`) |
| 0.200.0 | `get_usage` `turn_memories` is present when the deployment stores turns for the workspace's plan or the workspace holds turns ([memory-cloud#3147](https://github.com/kagura-ai/memory-cloud/issues/3147)) | pass through (documented on `UsageInfo.turn_memories`) |
| 0.200.0 | the plan tier rows serve `turn_memory_limit` / `turns_per_day` ([memory-cloud#3147](https://github.com/kagura-ai/memory-cloud/issues/3147)) | not wrapped |

`kagura-memory recall --semantic-weight W --bm25-weight W` follows the Python
CLI (python-sdk #367): each a float from 0 to 1 (exit 2 otherwise), the pair
checked locally as the client checks it (exit 2, in the Python CLI's words),
sent only when given and never dropped by the shape-flag retry. A server from
0.82.0 to 0.199.x that lists them in `unknown_arguments` gets a `note:` naming
the 0.200.0 floor on stderr, as does a refused shape-flag retry that still
sent them.

## 0.25.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.196.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows memory-cloud's own contract at 0.196.0).

### What memory-cloud 0.194.0 – 0.196.0 changed for this SDK

The server source and schema fixtures at `v0.193.0` and `v0.196.0` were
compared with this SDK
([#170](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/170),
[#171](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/171),
[#172](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/172)).
The OpenAPI snapshot adds two REST operations (`GET
/api/v1/contexts/{id}/search-config/diagnosis` and `PUT
/api/v1/admin/plans/workspaces/{workspace_id}/eligible-on-grant`) and
removes none; it adds the schemas `AdminEligibleOnGrantResponse`,
`AdminUpdateEligibleOnGrantRequest` and the five `SearchDiagnosis*`
schemas, and these properties: `unjudged_count`, `unjudged_hold_days` and
`can_turn_off` on `StoreTurnsResponse`; `issued_by_other` on
`APIKeyResponse`, `APIKeyCreateResponse` and `MemberAPIKeyResponse`;
`status` on `RegenerateAPIKeyResponse` and `RegenerateOAuthSecretResponse`;
`kmc_api_key_returned` on `RotateKmcKeyResponse`; `eligible_on_grant` on
`AdminWorkspacePlanInfo` and `WorkspaceQuotaDetail`; and
`old_eligible_on_grant` / `new_eligible_on_grant` on `PlanChangeAuditEntry`.
The MCP tool schema fixture adds no tool and removes none: `update_context`
drops `store_turns_ack`. The changes this SDK acts on are covered by
contract tests with mocked transports; no call was made through this SDK to
a live server for this release.

Per-surface floor: **0.194.0** `StoreTurns.unjudged_count` /
`unjudged_hold_days` and `ContextStats.turns_unjudged`; **0.195.0**
`KaguraStoreTurnsOffError`, `RememberBatchItemResult.reason`
(`store_turns_off`), `StoreTurns.can_turn_off` and the `web_session` value
of `StoreTurns.disabled_reason`; **0.196.0** `MemberAPIKey.issued_by_other`.
Removed: `UpdateContextOptions.storeTurnsAck`, `SetStoreTurnsOptions.ack`,
and the turn-on (`storeTurns: true`, `enabled: true`), which throws before
any request. Deprecated: `KaguraStoreTurnsNoticeError`,
`StoreTurnsNoticeReply`.

| Server | Change | This SDK |
|---|---|---|
| 0.194.0 | `GET` / `PUT …/store-turns` add `unjudged_count` and `unjudged_hold_days`; `get_context_info` carries `stats.turns_unjudged` when above 0 ([memory-cloud#3098](https://github.com/kagura-ai/memory-cloud/issues/3098)) | `StoreTurns.unjudged_count` / `unjudged_hold_days`, `ContextStats.turns_unjudged` (below) |
| 0.194.0 | the store_turns notice is version `"2"`; a turn-on with `ack` `"1"` gets the notice again ([memory-cloud#3098](https://github.com/kagura-ai/memory-cloud/issues/3098)) | pass through: the SDK never sent a fixed version, and from 0.25.0 sends none |
| 0.194.0 | the turn lane of the user-fact mark, the daily catch-up job, `TURN_UNJUDGED_HOLD_DAYS`; the search diagnosis route (a browser session only: API keys and OAuth tokens get `403`) ([memory-cloud#3098](https://github.com/kagura-ai/memory-cloud/issues/3098), [memory-cloud#3101](https://github.com/kagura-ai/memory-cloud/issues/3101)) | not wrapped |
| 0.195.0 | a `conversation` write to a context that does not store turns is refused: `remember`, `remember_batch` items and `update_memory(external_id=…)` answer `conflict` with `reason` `store_turns_off` and store nothing; the lint code `store_turns_off` is gone ([memory-cloud#3104](https://github.com/kagura-ai/memory-cloud/issues/3104)) | `KaguraStoreTurnsOffError`; the batch row's `reason` (below) |
| 0.195.0 | an edit no longer gives a memory the type `conversation` (`store_turns_off` while the setting is off, `validation_error` while it is on); an `external_id` replacement of a stored turn must itself be a `conversation` write (`validation_error`) ([memory-cloud#3104](https://github.com/kagura-ai/memory-cloud/issues/3104)) | `KaguraStoreTurnsOffError` / `KaguraError` (`validation_error`); documented on the sending contract |
| 0.195.0 | turning `store_turns` on needs a web session: `update_context(store_turns=true)` and `PUT …/store-turns` with an API key or OAuth token answer `permission_denied` / `403 AUTH-101`; `update_context` drops `store_turns_ack`, and its `status: "notice"` reply no longer occurs ([memory-cloud#3104](https://github.com/kagura-ai/memory-cloud/issues/3104)) | removed (below): the turn-on, `storeTurnsAck`, `ack`; `KaguraStoreTurnsNoticeError` and `StoreTurnsNoticeReply` deprecated |
| 0.195.0 | `disabled_reason` `web_session`, the field `can_turn_off`, notice version `"3"`; turning it off is not blocked by the capacity lock or by the creator's workspace role ([memory-cloud#3104](https://github.com/kagura-ai/memory-cloud/issues/3104)) | `StoreTurns.can_turn_off`; `disabled_reason` and `notice_version` stay strings |
| 0.195.0 | the `write` tool profile (`?profile=write`) ([memory-cloud#3107](https://github.com/kagura-ai/memory-cloud/issues/3107)) | pass through: the SDK enumerates no profile names; `?profile=` in the MCP URL is sent as given |
| 0.195.0 | member removal and account erasure delete private contexts; `transfer_context_creator` refuses contexts with stored turns ([memory-cloud#3110](https://github.com/kagura-ai/memory-cloud/pull/3110)) | not wrapped |
| 0.196.0 | `issued_by_other` on the key listings and the mint answer; such a key reaches none of its holder's private contexts and administers nothing ([memory-cloud#3116](https://github.com/kagura-ai/memory-cloud/pull/3116)) | `MemberAPIKey.issued_by_other` (`mintMemberKey`, `listMemberKeys`, `auth list-keys --json`) (below) |
| 0.196.0 | the member credential regenerate routes answer `status: "revoked"` with `key` / `client_secret` `null` for another member; `RotateKmcKeyResponse.kmc_api_key` is nullable with `kmc_api_key_returned` ([memory-cloud#3116](https://github.com/kagura-ai/memory-cloud/pull/3116)) | not wrapped |
| 0.196.0 | `required_plan` of a quota refusal counts the add-ons the workspace keeps: it can name a lower plan, and is `null` on the top plan and when no plan holds the request ([memory-cloud#3111](https://github.com/kagura-ai/memory-cloud/issues/3111)) | pass through: `requiredPlan` as sent, no plan derived (documented) |
| 0.196.0 | a plan storage limit of 0 means no file storage: an upload is refused with `QUOTA-001`, `quota_type` `storage_bytes`, `limit: 0`; the usage API reports `limit: 0` ([memory-cloud#3112](https://github.com/kagura-ai/memory-cloud/issues/3112)) | `KaguraQuotaError.limit` `0` (documented); the storage meter is not wrapped |
| 0.196.0 | `eligible_on_grant` on the admin plan answers and its `PUT` route; `eligible_for=kagura-public` needs it for a granted Max plan ([memory-cloud#3114](https://github.com/kagura-ai/memory-cloud/issues/3114)) | not wrapped |

**Unjudged stored turns (0.194.0, #170).** `getStoreTurns` / `setStoreTurns`
return `unjudged_count` and `unjudged_hold_days` as sent; the model leaves
them out when an older server does not send them. `unjudged_count` says how
many stored turns the user-fact mark has not judged yet and promises no
judgement; `unjudged_hold_days` is how long such a turn is kept past the
retention period where the mark runs (`0`: removed at the period).
`ContextStats.turns_unjudged` comes from `getContextInfo`, only when above 0.

**Stored turns are turned on in the web UI only (0.195.0, #171).**
`KaguraStoreTurnsOffError` is thrown by `remember` and `updateMemory` for
the `conflict` with `reason` `store_turns_off` (a `KaguraError` whose `code`
stays `"conflict"`); `rememberBatch` reports it on the item's row. A client
that sends turns stops for the session on it. The turn-on is gone:
`UpdateContextOptions.storeTurns` and `SetStoreTurnsOptions.enabled` take
only `false`, `true` throws before any request, and `storeTurnsAck` / `ack`
are removed (a value from untyped code is ignored). Against memory-cloud
0.193.0 – 0.194.x the setting is turned on in the web UI as well.
`StoreTurns.can_turn_off` is left out of the model when an older server
does not send it.

**Keys issued by someone else (0.196.0, #172).** `MemberAPIKey.issued_by_other`
is read from `mintMemberKey` and `listMemberKeys` and printed by
`kagura-memory auth list-keys --json`, only when the server sends it, so the
dumps against an older server stay those of the Python CLI 0.44.0.

**Passed through with no SDK change.** The notice versions `"2"` (0.194.0)
and `"3"` (0.195.0); the `write` tool profile (0.195.0); `required_plan`
(0.196.0), which the SDK has always read as sent.

**Not wrapped.** The search diagnosis route (0.194.0, session only); the
member credential regenerate routes, the connector key rotation, the
workspace usage meters and the admin plan API with `eligible_on_grant`
(0.196.0); the Web UI changes, member removal and account erasure, the turn
retention and catch-up jobs and their settings (0.194.0 – 0.196.0).
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.24.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.193.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows the Python SDK 0.53.0).

### What memory-cloud 0.192.0 – 0.193.0 changed for this SDK

The server source and schema fixtures at `v0.191.0` and `v0.193.0` were
compared with this SDK
([#162](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/162),
[#166](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/166),
[#167](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/167)).
The OpenAPI snapshot adds two REST operations (`GET` and `PUT
/api/v1/contexts/{id}/store-turns`) and removes none; it adds the
`include_turns` query parameter of `GET /api/v1/memory/list`, the schemas
`StoreTurnsResponse` and `StoreTurnsUpdate`, and these properties:
`user_fact_mark` on the context search config response, update and export,
`store_turns` on the context response, `turn_memory_count` and
`store_turns_available` on the workspace plan info and `turn_memory_limit` /
`turns_per_day` on its quotas. It removes the schemas `SelectorReport` and
`SpanRef` and these properties: the six `llm_selector_*` fields of the
context search config response, `llm_selector_enabled` of its update and
export, `spans` on the memory response, `selector` on the recall response,
and `llm_selector` / `max_llm_selector_contexts` on the plan tier rows and
quota breakdown. The MCP tool schema fixture adds no tool and removes none:
`update_search_config` drops `llm_selector_enabled` and adds
`user_fact_mark` (`auto` / `off`), `update_context` adds `store_turns` and
`store_turns_ack`, and `bootstrap` and `changes_since` add `include_turns`
(tool descriptions changed). The changes this SDK acts on are covered by
contract tests with mocked transports; no call was made through this SDK to
a live server for this release.

Per-surface floor: **0.193.0** `updateSearchConfig({ userFactMark })`,
`SearchConfig.user_fact_mark` and the `context_off` value of
`SearchConfig.user_fact_mark_state`; `updateContext({ storeTurns,
storeTurnsAck })`, `getStoreTurns`, `setStoreTurns`,
`KaguraStoreTurnsNoticeError`, `ContextDetail.store_turns`
(`StoreTurnsBlock`), `ContextStats.turn_memories`, `UsageInfo.turn_memories`,
`KaguraFeatureNotAvailableError.storeTurnsPaused`, the `quota_type`s
`turn_memories` and `turns_per_day`, and `includeTurns` on `bootstrap`,
`changesSince`, `listMatching` and `listMemories`. Removed:
`updateSearchConfig({ llmSelectorEnabled })`, `kagura-memory context
search-config --llm-selector / --no-llm-selector` and the six
`SearchConfig.llm_selector_*` fields.

| Server | Change | This SDK |
|---|---|---|
| 0.192.0 | the recall LLM selector is removed: `update_search_config` over MCP refuses `llm_selector_enabled` with `invalid_argument` (REST ignores the field), the search-config answers drop the six `llm_selector_*` keys, the recall models drop `selector` and `spans`, `/system/info` drops `features.llm_selector_require_plan`, and the plan answers drop the `llm_selector` feature, `max_llm_selector_contexts` and the `quota_type` `llm_selector_contexts` ([memory-cloud#3077](https://github.com/kagura-ai/memory-cloud/issues/3077)) | removed (below): the option, the two CLI flags and the six `SearchConfig` fields; `ServerFeatures.llm_selector_require_plan`, `RecallSelector`, `RecallResponse.selector` and `RecallResult.spans` stay, deprecated, for older servers' replies |
| 0.192.0 | two more sentences in the MCP server instructions on writing user facts ([memory-cloud#3088](https://github.com/kagura-ai/memory-cloud/issues/3088)) | pass through: the SDK keeps no copy of the instructions |
| 0.192.0 | Web UI: the context list stops prefetching row links; an exception while a page renders ends on an error page of the application ([memory-cloud#3084](https://github.com/kagura-ai/memory-cloud/issues/3084)) | not wrapped |
| 0.193.0 | the search config's `user_fact_mark` (`auto` / `off`) on `PUT /api/v1/contexts/{id}/search-config` and MCP `update_search_config`, reported by the search-config answers, `get_context_info` and the context export; owner or workspace owner/admin only; `user_fact_mark_state` adds `context_off` ([memory-cloud#3095](https://github.com/kagura-ai/memory-cloud/issues/3095)) | `updateSearchConfig({ userFactMark })`, `SearchConfig.user_fact_mark`, `--user-fact-mark auto\|off` (below) |
| 0.193.0 | stored conversation turns: the per-context `store_turns` setting with a notice to acknowledge, on REST (`GET` / `PUT /api/v1/contexts/{id}/store-turns`, `409` `store_turns_notice_required`) and MCP (`update_context(store_turns, store_turns_ack)`, `status: "notice"`) ([memory-cloud#3091](https://github.com/kagura-ai/memory-cloud/issues/3091)) | `getStoreTurns` / `setStoreTurns`, `KaguraStoreTurnsNoticeError`, `updateContext({ storeTurns, storeTurnsAck })`, `StoreTurnsNoticeReply` (below) |
| 0.193.0 | `context.store_turns` on `get_context_info` and `bootstrap` while the setting is on; `turn_memories` on the context stats and `get_usage` ([memory-cloud#3091](https://github.com/kagura-ai/memory-cloud/issues/3091)) | `ContextDetail.store_turns` (`StoreTurnsBlock`), `ContextStats.turn_memories`, `UsageInfo.turn_memories` (below) |
| 0.193.0 | `list` (`filters.include_turns`), `GET /api/v1/memory/list` (`include_turns`), `changes_since` and `bootstrap` (`include_turns`) leave stored turns out unless asked ([memory-cloud#3091](https://github.com/kagura-ai/memory-cloud/issues/3091)) | `includeTurns` on `listMatching`, `listMemories`, `changesSince` and `bootstrap` (below) |
| 0.193.0 | refusals: `feature_not_available` with `store_turns_paused`, the `quota_type`s `turn_memories` / `turns_per_day`, `conflict` with `reason` `store_turns_on`, `stored_turns_remain`, `store_turns_private_only`, `store_turns_share_key`, `store_turns_mark_off` or `store_turns_changed` ([memory-cloud#3091](https://github.com/kagura-ai/memory-cloud/issues/3091)) | `KaguraFeatureNotAvailableError.storeTurnsPaused`; the quota types read as `KaguraQuotaError` with or without a `gate`; the conflicts are a `KaguraError` with `details.reason` |
| 0.193.0 | the write lint code `store_turns_off` for a `conversation` write to a context that does not store turns; `rollback_session` skip causes `turn_not_private` / `turn_pool_full`; reworded tool descriptions and the guide topic `store_turns` ([memory-cloud#3091](https://github.com/kagura-ai/memory-cloud/issues/3091)) | pass through: documented, returned as sent |
| 0.193.0 | the REST context answer's `store_turns`; the plan answer's `turn_memory_count`, `turn_memory_limit`, `turns_per_day` and `store_turns_available`; the turn retention job; the admin answers drop `max_llm_selector_contexts` and `llm_selector_deactivated` ([memory-cloud#3091](https://github.com/kagura-ai/memory-cloud/issues/3091), [memory-cloud#3077](https://github.com/kagura-ai/memory-cloud/issues/3077)) | not wrapped |

**The recall LLM selector switch is removed (0.192.0, #162).** This is step
2 of the SDK's removal; 0.23.0 deprecated it and is the last release that
can set it. `UpdateSearchConfigOptions.llmSelectorEnabled`, its
once-per-client warning and `kagura-memory context search-config
--llm-selector / --no-llm-selector` are gone: the SDK never sends
`llm_selector_enabled`, an option of that name from untyped code is ignored,
and the two flags are unknown options (exit 2). memory-cloud 0.115.0 to
0.190.x still act on a stored flag (0.191.0 keeps it with no effect); switch
it there in the web UI or over REST. The six `SearchConfig.llm_selector_*`
fields are removed from the type and from the CLI's model dumps; a reply
from an older server that still carries them reads as before
(`getContextInfo` and `updateSearchConfig` return it as sent, the model
reading drops the keys). `ServerFeatures.llm_selector_require_plan`,
`RecallSelector`, `RecallResponse.selector` and `RecallResult.spans` stay,
deprecated, for replies from servers before 0.191.0 / 0.192.0, and
`llm_selector_contexts` stays a tier quota type for them.

**The user-fact mark setting (0.193.0, #166).** `updateSearchConfig({
userFactMark: "auto" | "off" })` sends `user_fact_mark` only when set; a
server before 0.193.0 refuses the argument with `invalid_argument`.
Changing it takes the context owner or a workspace owner/admin in every
deployment (`KaguraPermissionError` with `requiredRole` `"owner"`), sending
the stored value is a no-op, and one call can turn the lane on with the mark
off. `SearchConfig.user_fact_mark` reads it back (`updateSearchConfig`'s
`config`, `getContextInfo`'s `search_config`), left out of the model dump
when an older server does not send it. `SearchConfig.user_fact_mark_state`
may read `"context_off"`; the type stays `string`. CLI: `kagura-memory
context search-config --user-fact-mark auto|off`.

**Stored conversation turns (0.193.0, #167).** Every new argument is sent
only when set, and a reply without the new keys reads as before.
`getStoreTurns(contextId)` and `setStoreTurns({ contextId, enabled, ack,
turnRetentionDays })` wrap the REST route (`StoreTurns`); turning it on
without a current `ack` throws `KaguraStoreTurnsNoticeError` (`notice`,
`noticeVersion`). `updateContext({ storeTurns: true })` without a current
`storeTurnsAck` returns the `status: "notice"` reply
(`StoreTurnsNoticeReply`) and applies nothing; `storeTurnsAck` without
`storeTurns: true` throws before any request. The SDK never sends an
acknowledgement on its own. `ContextDetail.store_turns` (`StoreTurnsBlock`)
comes from `getContextInfo` and `bootstrap` while the setting is on
(`bootstrap` reads it fail-open: unreadable is `null`); a client sends turns
only while its `send` is `true`. On a server before 0.193.0 the MCP
arguments are refused with `invalid_argument`, `listMatching`'s
`includeTurns` with `validation_error`, `listMemories`' is ignored, and the
REST route answers `KaguraNotFoundError`.

**Passed through with no SDK change.** The server instructions sentences
(0.192.0); the lint code `store_turns_off`, the `rollbackSession` skip
causes `turn_not_private` / `turn_pool_full`, the guide topic `store_turns`
and the reworded tool descriptions (0.193.0).

**Not wrapped.** The Web UI changes (0.192.0, 0.193.0); the REST context
answer's `store_turns`, the plan answer's turn fields and
`store_turns_available`, the turn retention job and its settings, and the
admin answers (0.193.0); and the `/internal` routes. `MIN_SERVER_VERSION`
stays **0.75.0**.

## 0.23.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.191.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows the Python SDK 0.52.0).

### What memory-cloud 0.185.0 – 0.191.0 changed for this SDK

The server source and schema fixtures at `v0.184.0` and `v0.191.0` were
compared with this SDK
([#161](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/161),
[#162](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/162),
[#163](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/163)).
The OpenAPI snapshot adds four REST operations (the never-delivered count of
a context, the public MCP endpoint usage statistics, the sync-installation
publication usage statistics and the sync schema upgrade) and removes none;
it adds nine schemas (the bodies of those routes and the sync run's
`IndexProgress`) and these properties: `user_fact_mark_state` on the context
search config response, `pending_events` on the indexer status,
`budget_limited_phases` on the Sleep report summary and detail,
`user_fact_mark` on the plan tier feature row, `index_progress` on the sync
run detail and `record` / `field` / `reason` on the sync worker error; it
removes no schema and no property. The MCP tool schema fixture is unchanged:
no tool or input property is added, removed or renamed (tool descriptions
changed). The changes this SDK acts on are covered by contract tests with
mocked transports; no call was made through this SDK to a live server for
this release.

Per-surface floor: **0.186.0** `IndexerStatusResponse.pending_events` and
`SleepReport.budget_limited_phases`; **0.188.0** the `RollbackSummary`
counters `supersede_links_reversed`, `supersede_links_kept` and
`supersede_candidates_restored`; **0.190.0** `SearchConfig.user_fact_mark_state`
and `ServerFeatures.user_fact_mark_require_plan`. Deprecated:
`updateSearchConfig({ llmSelectorEnabled })` and `kagura-memory context
search-config --llm-selector / --no-llm-selector`, which have no effect from
**0.191.0**.

| Server | Change | This SDK |
|---|---|---|
| 0.185.0 | memories are kept until deleted: nothing removes a memory for age, and `persistence.consolidation_archive_min_age_days` of `remember` / `update_memory` is always `null` ([memory-cloud#3021](https://github.com/kagura-ai/memory-cloud/issues/3021)); recall-time association learning is opt-in; delivery times are recorded, not exposed | pass through: no argument and no reply shape changes |
| 0.186.0 | `GET /api/v1/resources/{id}/indexer-status` adds `pending_events` ([memory-cloud#3038](https://github.com/kagura-ai/memory-cloud/issues/3038)) | `IndexerStatusResponse.pending_events` (below) |
| 0.186.0 | Sleep run summaries carry `budget_limited_phases`, `{phase: "skipped" \| "cut"}`, on the REST report list and detail, `get_sleep_history` and `get_sleep_report` ([memory-cloud#3019](https://github.com/kagura-ai/memory-cloud/issues/3019)) | `SleepReport.budget_limited_phases` (below) |
| 0.186.0 | MCP `list` takes `filters={"never_delivered": true}`; `GET /api/v1/memory/list?never_delivered=true` and `GET /api/v1/contexts/{id}/never-delivered-count` ([memory-cloud#3022](https://github.com/kagura-ai/memory-cloud/issues/3022)) | `listMatching({ filters })` sends the filter as given; the REST list parameter and the count route are not wrapped |
| 0.186.0 | the MCP `reference` reply's memory carries `search_index: {searchable: false, state}` while `recall` cannot find it yet ([memory-cloud#3033](https://github.com/kagura-ai/memory-cloud/issues/3033)) | pass through: not typed; `reference` returns the reply as sent |
| 0.186.0 – 0.187.0 | owner statistics of a public MCP endpoint and of a sync installation's publication ([memory-cloud#3035](https://github.com/kagura-ai/memory-cloud/issues/3035)); the REST public search ignores `use_rerank` (marked deprecated) | not wrapped |
| 0.187.0 | the workspace memory limit is a typed quota refusal (`QUOTA-001`, `gate: "quota"`, `quota_type: "memories"`) ([memory-cloud#3022](https://github.com/kagura-ai/memory-cloud/issues/3022)) | already a `KaguraQuotaError` by its `gate`; no SDK change |
| 0.188.0 | `rollback_sleep_run`'s summary adds `supersede_links_reversed`, `supersede_links_kept` and `supersede_candidates_restored` for a run with `apply_supersede` actions ([memory-cloud#3020](https://github.com/kagura-ai/memory-cloud/issues/3020)) | `RollbackSummary` reads them (below) |
| 0.188.0 | a Sleep-applied supersede link neither hides nor folds: a `recall` row may carry `superseded_by` without `include_superseded`, and `changes_since` lists a `superseded` event for it; reworded `remember`, `recall`, `changes_since`, `get_sleep_report` and `rollback_sleep_run` descriptions ([memory-cloud#3020](https://github.com/kagura-ai/memory-cloud/issues/3020), [memory-cloud#3062](https://github.com/kagura-ai/memory-cloud/issues/3062)) | pass through: no argument and no reply shape changes; record schema version 2 of feed synchronization is not wrapped |
| 0.189.0 | the user-fact mark (off by default): a `user_facts` row may carry any `type` when it is the caller's own (or a linked account's), `fact` rows still come from every author; while the mark is on only the context owner or a workspace owner/admin may change `user_facts_lane` (`permission_denied`, REST `403 AUTH-101`), and sending the stored value is a no-op ([memory-cloud#3068](https://github.com/kagura-ai/memory-cloud/issues/3068)) | documented (below), no reply shape change; the refusal is the existing `KaguraPermissionError` with `requiredRole` `"owner"` |
| 0.189.0 | write lint code `user_fact_type` on `remember` and each `remember_batch` item; one more sentence in the MCP server instructions ([memory-cloud#3068](https://github.com/kagura-ai/memory-cloud/issues/3068)) | pass through: the lint entry comes back as sent, and the SDK keeps no copy of the instructions |
| 0.189.0 | the usage export `GET /api/v1/observability/events`: epoch order, `410 cursor_expired`, `503` with `Retry-After: 5` ([memory-cloud#3060](https://github.com/kagura-ai/memory-cloud/issues/3060)) | not wrapped |
| 0.190.0 | the search config reports `user_fact_mark_state` (`off`, `on` or `plan`; REST `null`, MCP left out when undetermined); `/system/info` adds `features.user_fact_mark_require_plan` ([memory-cloud#3076](https://github.com/kagura-ai/memory-cloud/issues/3076)) | `SearchConfig.user_fact_mark_state` and `ServerFeatures.user_fact_mark_require_plan` (below) |
| 0.190.0 | plan tier rows add `user_fact_mark` and its `feature_enforcement` entry; "User-Fact Mark" in the plans' feature lists ([memory-cloud#3076](https://github.com/kagura-ai/memory-cloud/issues/3076)) | not wrapped |
| 0.191.0 | the recall LLM selector no longer runs: `llm_selector_enabled` is accepted, stored and ignored, `llm_selector_effective` and `features.llm_selector_require_plan` are always `false`, and a `recall` reply carries no `selector` or `spans`; a later server release removes the argument ([memory-cloud#3077](https://github.com/kagura-ai/memory-cloud/issues/3077)) | deprecated (below): sent only when the caller sets it, with a warning |
| 0.191.0 | a `409` `RES-002` that only means a row lock is held carries `Retry-After: 1`; status, code and message are unchanged ([memory-cloud#3075](https://github.com/kagura-ai/memory-cloud/issues/3075)) | no SDK change: the SDK does not retry on its own; the refusal stays a `KaguraConnectionError` with `code` `"RES-002"` |
| 0.191.0 | sync activity reads no longer answer `409` during a synchronization; the operations status drops the `recall_selector` lane; `quota_usage` drops the `llm_selector` meter; the user-fact mark backfill command ([memory-cloud#3075](https://github.com/kagura-ai/memory-cloud/issues/3075), [memory-cloud#3077](https://github.com/kagura-ai/memory-cloud/issues/3077), [memory-cloud#3068](https://github.com/kagura-ai/memory-cloud/issues/3068)) | not wrapped |

**The recall LLM selector is switched off (0.191.0, #162).** From 0.191.0
recall no longer runs the selector for any context: no result is dropped or
cut to passages, and a `recall` reply never carries `selector` or `spans`.
`update_search_config` still accepts and stores `llm_selector_enabled` and
still reports it; `llm_selector_effective` is always `false`, and the plan
gate is gone. A later memory-cloud release removes the field, the argument
and the reply keys; from then a call that still sends `llm_selector_enabled`
is refused (`invalid_argument`, nothing changed). This release is step 1 of
the SDK's removal: nothing is removed. `updateSearchConfig` sends
`llm_selector_enabled` only when `llmSelectorEnabled` is set, as before, so a
server before 0.191.0 still applies it, and then warns once per client
through `KaguraClientOptions.warn` (default `console.warn`).
`kagura-memory context search-config --llm-selector / --no-llm-selector` are
marked deprecated in their help, still send the value and print the warning
on stderr; without them nothing about the selector is sent. The six
`SearchConfig.llm_selector_*` fields, `ServerFeatures.llm_selector_require_plan`,
`RecallSelector`, `RecallResponse.selector` and `RecallResult.spans` stay and
are marked `@deprecated`; replies with or without these keys read as before,
and `llm_selector_contexts` stays a tier quota type for servers before
0.191.0. A later SDK release stops sending the argument and removes the
option, the flags and the fields.

**The user-fact mark (0.189.0, 0.190.0, #161, #163).** From 0.189.0 a
deployment can turn on a server-side user-fact mark (off by default). While
it runs, a `user_facts` row may be a memory of any `type` that the caller (or
an account linked to the caller's) wrote, besides the `fact` memories every
reader gets, so a client must not assume `type === "fact"` on such a row; and
changing `user_facts_lane` takes the context owner or a workspace
owner/admin: an editor gets `KaguraPermissionError` with `requiredRole`
`"owner"`, and sending the stored value is a no-op. `RecallResponse.user_facts`,
`SearchConfig.user_facts_lane`, `updateSearchConfig({ userFactsLane })`, the
`--user-facts-lane` help and the README say so. From 0.190.0 the mark can be
a plan feature, and `SearchConfig.user_fact_mark_state` (`updateSearchConfig`'s
`config`, `getContextInfo`'s `search_config`) reads `"off"` (the deployment
does not run the mark), `"on"` (it runs for this workspace) or `"plan"` (the
workspace's plan lacks the feature, so the lane returns `fact` memories
only), typed `string` so a newer value passes; it is computed by the server
and never sent, and it is left out of the model dump when the server does
not send it. `ServerFeatures.user_fact_mark_require_plan` (`getServerInfo`)
reads `false` when absent.

**Reply fields (0.186.0, 0.188.0, #161).** `IndexerStatusResponse.pending_events`
(`getIndexerStatus`, `resource indexer-status`): the resource's events the
indexer has not applied yet, `null` when the server has no resource row for
the slug. `SleepReport.budget_limited_phases` (`getSleepHistory`,
`getSleepReport`, `sleep history`, `sleep report`): `{phase: "skipped" |
"cut"}` with plain string values. `RollbackSummary.supersede_links_reversed`,
`supersede_links_kept` and `supersede_candidates_restored` (`rollbackSleepRun`,
`KaguraPartialRollbackError.summary`, `sleep rollback`): sent only for a run
with `apply_supersede` actions, so read them as `?? 0`. Each is left out of
the read and of the CLI's model dump when the server does not send it, so an
older server's reply reads and prints as before (the Python CLI 0.52.0 prints
its defaults there).

**Passed through with no SDK change.** The `user_fact_type` lint code and
the instructions sentence (0.189.0); the `reference` reply's `search_index`
and `listMatching`'s `never_delivered` filter (0.186.0); the memory-limit
quota refusal (0.187.0); the Sleep-applied supersede links in `recall` and
`changes_since` (0.188.0); `Retry-After: 1` on a lock-wait `409 RES-002`
(0.191.0: send the same request again after a second); the reworded tool
descriptions (0.186.0 – 0.191.0); and 0.185.0's retention changes.

**Not wrapped.** The never-delivered count route and the REST list's
`never_delivered` parameter (0.186.0); the public MCP endpoint and sync
publication usage statistics (0.186.0, 0.187.0); feed synchronization's
record schema version 2 and its upgrade route (0.188.0); the usage export
(0.189.0); the plan tier rows' `user_fact_mark` (0.190.0); the sync activity
reads, the operations status, `quota_usage` and the backfill command
(0.191.0); and the `/internal` routes. `MIN_SERVER_VERSION` stays **0.75.0**.

## 0.22.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.184.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows the Python SDK 0.51.0).

### What memory-cloud 0.183.0 – 0.184.0 changed for this SDK

The server source and schema fixtures at `v0.182.0` and `v0.184.0` were
compared with this SDK
([#159](https://github.com/kagura-ai/kagura-memory-typescript-sdk/pull/159)).
The OpenAPI snapshot adds no REST operation and removes none; it adds one
schema (`SlotServiceResponse`), `services` on `SlotWorkspaceResponse`,
`user_facts_lane` on the context search config (response, update and export
schemas) and `user_facts` on `RecallResponse`, and removes no schema and no
property. The MCP tool schema fixture adds `update_search_config`'s
`user_facts_lane` (0.184.0) and removes nothing. In the tool definitions,
`remember` and `recall` gain reworded descriptions and the `recall` and
`update_search_config` return lines name `user_facts` and
`user_facts_lane`. The changes this SDK acts on are covered by contract tests
with mocked transports; no call was made through this SDK to a live server
for this release.

Per-surface floor: **0.184.0** `RecallResponse.user_facts`,
`SearchConfig.user_facts_lane`, `updateSearchConfig({ userFactsLane })` and
`context search-config --user-facts-lane / --no-user-facts-lane`.

| Server | Change | This SDK |
|---|---|---|
| 0.183.0 | `GET /api/v1/me/workspace-slots` (and the selection save) lists each workspace's integration services in force, `workspaces[].services` (`[{name, valid_until}]`) ([memory-cloud#3010](https://github.com/kagura-ai/memory-cloud/issues/3010)); the resource indexer runs a held-back resource at the first tick its limit allows ([memory-cloud#3009](https://github.com/kagura-ai/memory-cloud/issues/3009)) | not wrapped (this SDK does not call the workspace-slots route); no reply shape changes |
| 0.184.0 | user facts lane: with `user_facts_lane` on in a context's search config, `recall` also returns up to two of the context's `fact` memories not already in `results`, under `user_facts` ([memory-cloud#3014](https://github.com/kagura-ai/memory-cloud/issues/3014)) | `RecallResponse.user_facts`, `SearchConfig.user_facts_lane`, `updateSearchConfig({ userFactsLane })` and the CLI flags (below) |
| 0.184.0 | `remember` says to store each thing a user states about themselves as its own `fact` memory; `recall` says what `order='date'` returns ([memory-cloud#3013](https://github.com/kagura-ai/memory-cloud/issues/3013), [memory-cloud#3015](https://github.com/kagura-ai/memory-cloud/issues/3015)) | pass through: tool descriptions only, no argument or reply shape changes |

**User facts lane (0.184.0).** `RecallResponse.user_facts` carries the
lane's rows: `RecallResult` rows with their dates, kept apart from `results`
(never merged, not counted in `count`), with `content` under the rule `full`
sets for `results` (dropped from them too when the reply would not otherwise
fit `maxChars`). The key is present, possibly empty, when the lane ran, and
absent, never `null`, when it did not: the lane is off, the call filters by
`type`, uses `order: "date"` or `contextIds`, the reply is `degraded`, the
lane failed on the server, or the server predates it. `SearchConfig` gains
`user_facts_lane` (`updateSearchConfig`'s `config`, `getContextInfo`'s
`search_config`), left out of the model dump when the server does not send
it. `updateSearchConfig({ userFactsLane })` sets it, sent only when set
(`false` turns the lane off), so a call without it sends what it sent
before; a server from 0.82.0 to 0.183.x refuses the argument with
`invalid_argument`, one before 0.82.0 ignores it. `kagura-memory context
search-config --user-facts-lane / --no-user-facts-lane` sets it (giving both
is a usage error, exit 2; without either nothing is sent), and
`kagura-memory recall` prints `user_facts`, when the server sends it, after
`results`.

**Passed through with no SDK change.** The reworded `remember` and `recall`
tool descriptions (0.184.0) and the indexer timing fix (0.183.0): no
argument and no reply shape changes.

**Not wrapped.** The workspace-slots route and its `services` field
(0.183.0), the context export's `user_facts_lane`, and the `/internal`
routes. `MIN_SERVER_VERSION` stays **0.75.0**.

## 0.21.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.182.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surface follows the Python SDK 0.50.0).

### What memory-cloud 0.179.0 – 0.182.0 changed for this SDK

The server source and schema fixtures at `v0.178.0` and `v0.182.0` were
compared with this SDK
([#157](https://github.com/kagura-ai/kagura-memory-typescript-sdk/pull/157)).
The OpenAPI snapshot adds one REST operation (a sync-installation
publication-text route) and removes none; no schema and no property is
removed. The MCP tool schema fixture adds `recall`'s `order` and
`create_context`'s `workspace_id` (0.182.0) and removes nothing. The changes
this SDK acts on are covered by contract tests with mocked transports; no call
was made through this SDK to a live server for this release.

Per-surface floor: **0.182.0** `recall({ order })`, `RecallResult.date` /
`date_source`, `RecallResponse.order` and `recall --order`.

| Server | Change | This SDK |
|---|---|---|
| 0.179.0 | BM25 keyword weighting, normalized forms and a synonym file | no reply shape changes |
| 0.181.0 | resource-indexed memories are persistent and exempt from Sleep; public MCP endpoint text | no reply shape changes; `public_mcp_endpoint_live` on a context is not typed |
| 0.182.0 | `recall` takes `order`: `relevance` (default) or `date` ([memory-cloud#3004](https://github.com/kagura-ai/memory-cloud/issues/3004)) | `recall({ order })` and `recall --order` (below) |
| 0.182.0 | a connection's default context binds its workspace; on an unbound connection `list_contexts` lists every member workspace (items carry `workspace: {id, name}`, `skipped_workspaces`, no `limit` / `can_create`), `create_context` takes `workspace_id` and answers `workspace_required` when ambiguous; a call counts in the workspace of the context it names ([memory-cloud#3000](https://github.com/kagura-ai/memory-cloud/issues/3000), [memory-cloud#3001](https://github.com/kagura-ai/memory-cloud/issues/3001), [memory-cloud#3002](https://github.com/kagura-ai/memory-cloud/issues/3002)) | pass through; with no `can_create` the `createContext` pre-check leaves the decision to the server; `workspace_required` is a `KaguraError` |

**Date order (0.182.0).** `recall({ order })` takes `"relevance"` (the
default, the reply as before) or `"date"` (`RecallOrder`), checked locally
(another value throws before any request) and sent only when set, so a call
without it sends what it sent before. With `"date"` the server runs the same
search and returns the results oldest first; each row carries `date`
(`YYYY-MM-DD`, UTC) and `date_source` (`RecallDateSource`: `event`, `observed`
or `created`), ties keep relevance order, and the reply carries `order:
"date"`; `confidence`, `full` and `maxChars` still follow relevance rank. Date
order includes superseded rows unless `include_superseded` is `false`, so
`includeSuperseded: false` is sent when `order` is set. A server from 0.82.0 to
0.181.x refuses `order` with `invalid_argument`; one before 0.82.0 ignores it.
`kagura-memory recall --order relevance|date` checks the choice locally (exit
2), is sent only when given and is never dropped by the shape-flag retry.

**Not wrapped.** `createContext({ workspaceId })` (0.182.0), the
sync-installation publication-text route and the `/internal` routes.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.20.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.178.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0; the new surfaces follow the Python SDK 0.48.0 and 0.49.0).

### What memory-cloud 0.162.0 – 0.178.0 changed for this SDK

The server source and schema fixtures at each tag were compared with this SDK
([#154](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/154)).
From `v0.170.0` to `v0.176.0` the MCP tool definitions and the MCP tool schema
fixture are unchanged, and the OpenAPI snapshot grew from 437 to 447 REST
operations with none removed, no schema removed and no property removed or made
required. From `v0.176.0` to `v0.178.0` the REST operations are the same 447;
the MCP schema adds the tool `list_workspaces`, `list_contexts`'
`workspace_id` and `update_search_config`'s `fusion`, and nothing is removed.
0.161.0 – 0.170.0 was compared for 0.19.1 (identical MCP input schemas, 60 REST
operations added, none removed). The changes this SDK acts on are covered by
contract tests with mocked transports; no call was made through this SDK to a
live server for this release.

Per-surface floors: **0.161.0** `?notices=off` (`kagura-memory-mcp --notices
off`, `kagura-memory setup claude|codex|hermes|openclaw --notices off`);
**0.170.0** `createContext`'s pre-check wording for a full workspace with unseen
contexts; **0.177.0** `listWorkspaces()`, `listContexts({ workspaceId })`,
`ListContextsResponse.other_workspaces` / `workspaces_hint`, `kagura-memory
workspace list` and `context list --workspace-id`; **0.178.0**
`updateSearchConfig({ fusion })`, `SearchConfig.fusion` / `fusion_effective`
and `context search-config --fusion`.

| Server | Change | This SDK |
|---|---|---|
| 0.161.0 | `?notices=off` on the MCP URL keeps service notices out of `bootstrap` replies (first `notices` value, trimmed, any case; [memory-cloud#2762](https://github.com/kagura-ai/memory-cloud/issues/2762)) | `kagura-memory-mcp --notices off` and `setup … --notices off` write it (below) |
| 0.162.0 | a service notice may name plans and then goes only to a `bootstrap` whose context is in a workspace on one of them | the `notices` block keeps its shape; passes through |
| 0.163.0 | an anonymous public MCP endpoint whose workspace budget is used up answers `usage_budget_exhausted` with `retry_after_seconds` (`MCP_PUBLIC_USAGE_BUDGET_ENABLED`, off by default) | a plain `KaguraError` with that `code`; the field stays in the envelope |
| 0.164.0 | a write to a feed-managed context answers `409` `SYNC-LOCKED` with `details.management_mode` (`SYNC_MANAGED_ENABLED`, off by default); MCP answers `conflict` beside `management_mode`, or the tool's own code | REST: `KaguraConnectionError` with `code` `SYNC-LOCKED` and the server's `details`; MCP: `KaguraError` with the code |
| 0.166.0 | a NUL character in a text id or filter is `422` `VAL-001` before any statement runs ([memory-cloud#2857](https://github.com/kagura-ai/memory-cloud/issues/2857)) | the server's validation error passes through |
| 0.169.0 / 0.170.0 | `list_contexts` lists the connection's workspace; `count` is the visible contexts ([memory-cloud#2884](https://github.com/kagura-ai/memory-cloud/issues/2884), [memory-cloud#2891](https://github.com/kagura-ai/memory-cloud/issues/2891)) | documented in 0.19.1; `createContext`'s message now in the Python SDK 0.48.0's words (below) |
| 0.171.0 | `create_edge` / `update_edge` / `delete_edge` on a `supersedes` edge of a feed-managed context, and single resource ingest to a feed target, answer `409` `SYNC-LOCKED`; resource ingest refuses `event_metadata` with `sync_run_id` or `installation_generation` (`422`) | pass through |
| 0.172.0 | workspace slot suspension (off by default): REST `403` `SLOT-001` with `details.gate` `workspace_slot`, MCP `workspace_suspended`; `/api/v1/workspace/embedding-status`, `/api/v1/system/embedding/models` and MCP `get_usage` need workspace membership; a workspace-scoped API key whose owner is not a member of its workspace answers `401` | REST: the generic `HTTP 403: <detail>` mapping with `code` `SLOT-001`; MCP: `KaguraError` `workspace_suspended`; pass through |
| 0.173.0 | connector keys call only `recall`, `remember`, `create_edge`, `reference`, `update_memory`, `list_edges`, `delete_edge`, `forget` and `get_context_info`; every other tool (`list_workspaces` and `list_contexts` included) and every REST route answers `AUTH-204` | the SDK's permission errors; pass through |
| 0.174.0 / 0.175.0 | a hybrid recall, and a routed one, answer from keyword search with `degraded: true` when the self-hosted inference server or the embedding is unavailable | already typed (`degraded`, `degraded_reason`) |
| 0.175.0 | `reference`'s `memory_not_found` may carry `similar_ids: [{memory_id, summary, summary_cut?}]` ([memory-cloud#2959](https://github.com/kagura-ai/memory-cloud/issues/2959)) | `KaguraNotFoundError`; the envelope field is kept, not typed |
| 0.173.2 / 0.175.0 / 0.172.0 | `GET /api/v1/resources/{id}/schema`'s field `description` defaults to `""`; `/api/v1/system/info` adds `kagura_public_return_url` and `features.workspace_slots` | read as before (`description` is always sent; `getServerInfo` keeps the new keys) |
| 0.176.0 | `HYBRID_FUSION` (`weighted`, `rrf`, `keyword_floor`) chooses the deployment's fusion ([memory-cloud#2958](https://github.com/kagura-ai/memory-cloud/issues/2958)) | no reply shape changes; `fusion_effective` may read `keyword_floor` (below) |
| 0.177.0 | `list_workspaces`, `list_contexts(workspace_id)`, `other_workspaces` / `workspaces_hint` ([memory-cloud#2972](https://github.com/kagura-ai/memory-cloud/issues/2972)) | `listWorkspaces()`, `listContexts({ workspaceId })`, `workspace list`, `context list --workspace-id` (below) |
| 0.178.0 | per-context `fusion` on `update_search_config`; `fusion` / `fusion_effective` in its `config` and in `get_context_info`'s `search_config` ([memory-cloud#2980](https://github.com/kagura-ai/memory-cloud/issues/2980)) | `updateSearchConfig({ fusion })`, `SearchConfig.fusion` / `fusion_effective`, `context search-config --fusion` (below) |

**Per-context fusion (0.178.0).** `updateSearchConfig({ fusion })` sends
`fusion` only when set, as given: the value is not checked locally. `auto` (the
default, also for a context that never set it) is `weighted` when the context's
weights are not 0.6 / 0.4, else the deployment's `HYBRID_FUSION`; `rrf`
(reciprocal rank fusion, the weights unused) suits conversation and work
history; `weighted` with a higher `semanticWeight` suits documents and manuals.
A recall over several contexts follows the first one's. The server validates the
value with the same model as REST and refuses another one with
`invalid_search_config` (`backend/src/mcp_server/tools/search_config.py`); a
server from 0.82.0 to 0.177.x refuses the argument with `invalid_argument` and
`unknown_arguments: ["fusion"]`, changing nothing (`find_unknown_arguments`,
from 0.82.0), and one before 0.82.0 drops it unread: the call succeeds and
stores no fusion. Both `update_search_config`'s `config` and `get_context_info`'s
`search_config` carry `fusion` (stored) and `fusion_effective` (what recall uses:
`weighted`, `rrf` or the deployment's `keyword_floor`). `SearchConfig` types
both as optional strings, so a newer value passes; the `SearchConfig` model in
`src/pyModels.ts` reads them only when sent, so an older server's reply reads
and dumps as before. Read `fusion`, never `fusion_effective`, before writing the
setting back. `kagura-memory context search-config --fusion auto|rrf|weighted`
checks the choice locally (exit 2 otherwise), as the Python CLI 0.49.0 does. The
`updateSearchConfig` notes also now say that a missing or unreachable context
answers `context_not_found` (`KaguraNotFoundError`, from memory-cloud 0.126.0);
they said `permission_denied`.

**`list_workspaces` and `list_contexts(workspace_id)` (0.177.0).**
`listWorkspaces()` calls `list_workspaces` with no arguments and returns
`AccountWorkspaceList` (`status`, `workspaces: [{id, name, role, current,
usable, reason?}]`, `total`), checked by the model of the same name, as in the
Python SDK 0.49.0; `reason` is the code `list_contexts(workspace_id=<id>)` would
answer: `workspace_suspended` or `feature_not_available`. The tool is in the
`full` profile only, callable from any URL; a workspace-scoped API key sees only
its workspace; it is exempt from the slot gate and from the daily MCP call
limit, so it answers while the connection's workspace is suspended
(`backend/src/mcp_server/tools/workspaces.py`, `_slot_gate.py`). A server before
0.177.0 answers `unknown_tool`. `listContexts({ workspaceId })` sends
`workspace_id` only when set, as given; a blank one (`""` or whitespace) throws
before any request, since the server reads `""` as unset and would list the
connection's workspace, and `context list --workspace-id` must be a UUID (exit
2). A non-UUID is `invalid_argument`, as is the argument on a server from
0.82.0 to 0.176.x; one before 0.82.0 ignores it and lists the connection's
workspace. A
workspace the caller is not a member of, a deleted one, and under a
workspace-scoped key any but the key's answer `permission_denied` (`your_role:
"not_a_member"`, `required_role: "viewer"`; `KaguraPermissionError`); a
suspended one `workspace_suspended`; one without a seat for the account
`feature_not_available` (`KaguraFeatureNotAvailableError`). For a workspace other
than the connection's, `count` / `total` describe that workspace, `limit` and
`can_create` are absent (`create_context` creates in the connection's
workspace), and an empty listing gets a hint saying contexts there are created
from a connection to it (`/mcp/w/<id>`). Every `list_contexts` reply may carry
`other_workspaces`, the account's usable workspaces besides the listed one
(present only when there are any; never under a workspace-scoped key), and
`workspaces_hint`, a fixed text the `google` / `microsoft` views leave out.
`kagura-memory workspace list` prints the Python CLI 0.49.0's table, or with
`--json` the model's dump; it uses the usual credential chain, not the owner
key the rest of `workspace` needs. A connector key may not call
`list_workspaces` or `list_contexts` (`permission_denied`, `AUTH-204`; 0.173.0).

**`createContext` (0.170.0).** When the pre-check's `count` and `limit` are both
numbers and `count` is below `limit`, the `KaguraQuotaError` now reads, as the
Python SDK 0.48.0's: "This workspace is at its limit of `<limit>` contexts;
contexts you cannot see (for example ones private to other members) count
toward it. Delete unused contexts or upgrade the plan." `current` is `null`, as
in 0.19.1. Otherwise the message and `current` are unchanged.

**`--notices off` (0.161.0).** `kagura-memory-mcp --notices off` sets
`?notices=off` on the upstream URL at run time (never in the credentials file;
no environment variable). `kagura-memory setup claude|codex|hermes|openclaw
--notices off` writes it into the entry's URL, last in the query, and for Hermes
and OpenClaw too: the notices come in a tool reply, not in MCP instructions.
Setup never writes it unasked: a notice is delivered once per person, so only an
entry no person reads (a scheduled job, CI) should turn them off. A `setup
claude` re-run without the flag drops it and says so, as for the other query
flags; a `?notices=off` in `--mcp-url` is kept. The plugin `server_url` that
`setup claude` prints never carries it. Any value but `off` (any case, trimmed)
is refused before anything is written or started (exit 2).

**Not wrapped.** The workspace slot routes (`/api/v1/me/workspace-slots`), the
sync installation publication-domain routes, the share-key list by context, the
`eligible_for` filter of `/api/v1/me/workspaces`, the OIDC `ui_locales`
parameter and the `/internal` routes. `MIN_SERVER_VERSION` stays **0.75.0**.

## 0.19.1

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.170.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0).

From memory-cloud 0.169.0, `listContexts` lists the workspace bound to the
connection. A workspace-scoped API key takes precedence, followed by the
workspace in the MCP URL and then the user's current workspace.
From 0.170.0 `count` is the number of contexts visible to the caller before
name filtering or paging. Earlier releases returned workspace quota usage.
`total` is the page size. Use `can_create` to check capacity against the
workspace-wide `limit`. `hint` can also explain why the workspace is full
when the caller sees fewer contexts than that limit.
[Workspace selection](https://github.com/kagura-ai/memory-cloud/releases/tag/v0.169.0)
· [Visible context count](https://github.com/kagura-ai/memory-cloud/issues/2891)

`createContext` still uses `can_create` for the pre-check. When a full
workspace returns `count < limit`, the error reports the limit and sets
`KaguraQuotaError.current` to `null`. When `count >= limit` the existing
numeric error is preserved. On 0.170.0+ that number can be a lower bound
for workspace usage. A quota lookup failure (`limit: 0`) still lets the
server decide.

Comparing the server tags v0.161.0 and v0.170.0 showed identical MCP input
schemas and 60 added REST operations with zero removals. The new opt-in
sync and public MCP management routes are outside the SDK surface.
Existing SDK errors preserve server details for feed-managed write refusals.
The quota behavior is verified with mocked MCP responses.
[Server comparison](https://github.com/kagura-ai/memory-cloud/compare/v0.161.0...v0.170.0)

## 0.19.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.161.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0).

### What memory-cloud 0.156.0 – 0.161.0 changed for this SDK

The server source at each tag was compared with this SDK. No MCP tool input
property and no REST operation was removed between `v0.155.0` and `v0.161.0`.
The changes this SDK acts on are covered by contract tests with mocked
transports; no call was made through this SDK to a live server for this
release. The sections below give each feature's floor: **0.156.0** for
batch-level keys on `rememberBatch` items (#148), **0.158.0** for the `google`
/ `microsoft` tool views (#150), **0.160.0** for upload malware scanning
(#147) and **0.161.0** for `bootstrap`'s service notices (#149).

| Server | Change | This SDK |
|---|---|---|
| 0.156.0 | `remember_batch` items may repeat a batch-level key (`dedupe`, `tags_normalize`, `verbose`); items that agree set one the batch leaves unset, with a top-level `lint` ([memory-cloud#2753](https://github.com/kagura-ai/memory-cloud/issues/2753)) | items sent as given, `RememberBatchResult.lint` (#148) |
| 0.156.0 | more `details.event_phrase` phrases resolved ([memory-cloud#2751](https://github.com/kagura-ai/memory-cloud/issues/2751)) | `details` is sent as given |
| 0.156.0 | `details.event_direction` (`past` / `future`; other values refused; `update_memory(details=…)` replaces `details`, so the value is lost unless it is sent again) ([memory-cloud#2752](https://github.com/kagura-ai/memory-cloud/issues/2752)) | `details` is sent as given |
| 0.156.0 | write lint `event_date_mismatch` ([memory-cloud#2752](https://github.com/kagura-ai/memory-cloud/issues/2752)) | `lint` passes through |
| 0.156.0 | recall `hint` (opt-in on the server, MCP only) and the recall description ([memory-cloud#2754](https://github.com/kagura-ai/memory-cloud/issues/2754), [memory-cloud#2755](https://github.com/kagura-ai/memory-cloud/issues/2755)) | passes through |
| 0.157.0 / 0.159.0 | `GET /api/v1/system/info`: top-level `chatgpt_app_url` and `features.connector_channel_routing` (0.157.0); top-level `announcement_consent_version` and `features.email_signup`, `features.open_registration`, `features.provider_link_confirmation`, `features.system_admin` (0.159.0) (`backend/src/api/routes/system.py`) | `getServerInfo` returns them as sent; `SERVER_INFO` / `SERVER_FEATURES` in `src/pyModels.ts` check only the fields they declare |
| 0.158.0 | `?profile=google` and its alias `?profile=microsoft` ([memory-cloud#2773](https://github.com/kagura-ai/memory-cloud/issues/2773), [memory-cloud#2778](https://github.com/kagura-ai/memory-cloud/issues/2778)) | README and help text (#150); `describeTools()` / `guide()` answer `unknown_tool` there |
| 0.160.0 | upload malware scanning: `scan_status` on file objects, 409 `SCAN-001` / `SCAN-002` on `download-url` ([memory-cloud#565](https://github.com/kagura-ai/memory-cloud/issues/565)) | `FileObject.scan_status`, `KaguraFileScanPendingError`, `KaguraFileBlockedError` (#147) |
| 0.160.0 | with upload scanning on, the upload size limit drops to the scanner's stream limit when that limit is below the per-file cap (both default to 100 MiB). An upload over it gets the usual validation error (`backend/src/services/file_storage_service.py`, `scan_capped`) | the server's validation message passes through |
| 0.161.0 | `bootstrap` service notices ([memory-cloud#2762](https://github.com/kagura-ai/memory-cloud/issues/2762)) | `BootstrapResponse.notices`, printed by `kagura-memory bootstrap` (#149) |

**Not called by this SDK** (browser sign-in, session-only routes, admin
surfaces, connectors, OIDC):

- 0.157.0: workspace connector channel routes and the worker `capabilities`
  query; `GET /api/v1/memory-health` and the deprecated admin route.
- 0.158.0: `/.well-known/google-connected-apps` and the OAuth client changes
  for connected apps / Grok / `client_secret_basic`. This SDK signs in as a
  public device-flow client.
- 0.158.1: the optional OIDC provider.
- 0.159.0: email sign-up, provider-link confirmation, announcement emails, the
  `SYSTEM_ADMIN_MODE` setting and invitation accept rules.
- 0.160.0: Google / GitHub browser sign-in changes (the session clients take a
  caller-supplied fetch and never call `/auth/{provider}/login`) and admin
  operations status.
- 0.161.0: `GET /api/v1/me/workspaces` and its `/{workspace_id}/access`
  sub-route (OIDC access tokens with `workspaces:read` only,
  `backend/src/api/routes/me_workspaces.py`); MCP notice settings and admin
  notices.

Typing the pass-through fields (`event_direction`, the new `ServerFeatures`
flags, recall `hint`) is left for later.

### Upload malware scanning (#147)

`FileObject.scan_status`, `KaguraFileScanPendingError` and
`KaguraFileBlockedError` need memory-cloud **0.160.0**
([memory-cloud#565](https://github.com/kagura-ai/memory-cloud/issues/565)).
From that release every file object (the `files list` rows, the confirm reply,
a reserve 409's `existing_file`) carries `scan_status`: `unscanned` (uploaded
while scanning was off; downloadable), `pending`, `clean`, `infected` or
`error`. It is typed as a plain string, optional, so a reply from an older
server still reads; `kagura-memory files list` / `files upload` print it after
`context_id` when it is sent and print what they printed before when it is
not.

Scanning is off by default (`FILE_SCAN_ENABLED`). With it on, the download gate
(`ensure_downloadable` in `backend/src/services/file_scan_service.py`, run by
`FileStorageService.get_presigned_download` after the access checks, so a
caller who cannot read the file still gets the uniform 404) is an allow-list:
`clean` and `unscanned` pass, `pending` answers **409 `SCAN-001`**
(`FileScanPendingError`, `Retry-After: 30`, `details` `{file_id, scan_status:
"pending"}`), and every other state answers **409 `SCAN-002`**
(`FileBlockedError`, `details` `{file_id, scan_status}`). With it off, only an
`infected` file is refused (`SCAN-002`). A `clean` file can answer `SCAN-001`
again: with checksum binding off, or for a row under the legacy digest rule,
the server compares the stored object with the scanned version first and sets
a changed one back to `pending`. Both errors come in the canonical
`{error, message, details}` body with the exception's `response_headers`
(`backend/src/utils/exceptions.py`, `backend/src/api/main.py`).

`FilesClient.downloadUrl` (and every REST client, which share the mapping)
throws `KaguraFileScanPendingError` for a 409 `SCAN-001`, with `retryAfter`
from a numeric `Retry-After` (`null` otherwise), and `KaguraFileBlockedError`
for a 409 `SCAN-002`; both read `fileId` / `scanStatus` from `details` and keep
the server's `code` and `details`. **Both subclass `KaguraConnectionError`**, the
class a 409 had before, so an existing `instanceof KaguraConnectionError`
handler keeps catching them, as the Python SDK's classes of the same names do
([python-sdk#337](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/337)).
Only the status and the code decide: a scan code on another status, the
files API's dedup `409 RES-002` that `upload` reads its `existing_file` from,
and a refused `expectedVersion` (`409 RES-002`, `reason: "version_conflict"`)
are mapped as before. `kagura-memory files download-url` prints how long to
wait for `SCAN-001` and that the file cannot be downloaded for `SCAN-002`.

The reserve dedup 409 returns a duplicate whose scan is still `pending`, but
not one the scan blocked: that 409 carries no `existing_file`, and its message
ends "; an earlier upload of this file was blocked by the malware scan", so
`upload` throws it as the `KaguraConnectionError` it was. With scanning on, a
reserve larger than the scanner's stream limit (`clamd_stream_max_bytes`) is
refused when that limit is below the per-file cap (`file_object_max_size_mb`);
both default to 100 MiB. The refusal is the usual 422 `VAL-001`, its message
ending "(the largest file the malware scan checks)", and passes through.
Checked against the `v0.161.0` source; verified by contract tests with mocked
transports, no call to a deployment with scanning on.

### `rememberBatch` items may carry the batch-level keys (#148)

An item that carries `dedupe`, `tags_normalize` or `verbose` needs memory-cloud
**0.156.0** ([memory-cloud#2753](https://github.com/kagura-ai/memory-cloud/issues/2753);
`batch_level_values` and `_undeclared_keys` in
`backend/src/mcp_server/tools/batch.py`, unchanged up to 0.161.0). Up to 0.18.1
`rememberBatch` refused such an item before any request; it now sends the items
as given and leaves the decision to the server, which compares JSON type and
value after `remember`'s string coercion (`"true"` equals `true`, `1` does not):

- an item that repeats the value set on the batch is accepted;
- an item whose value differs from the batch's is refused (`invalid_argument`),
  that item only;
- with no batch value, when every otherwise accepted item that carries the key
  agrees on one valid value, the server applies it to the whole batch and adds
  a top-level `lint` entry `{code: "batch_level_argument", hint, subject}`
  (typed as `RememberBatchResult.lint` and read fail-open: the items are
  already written, so an entry that is no object is dropped and a value that
  is not a list is left out, never failing the reply); an item refused for
  another reason does not count;
- with no batch value, when those items disagree or agree on an invalid value,
  nothing is adopted and every item that carries the key is refused;
- with `atomic: true`, any refused item refuses the whole batch
  (`batch_refused`).

**Older servers differ.** memory-cloud 0.96.0 – 0.155.x refuse every item that
carries one of the three (`invalid_argument` per item, from `_undeclared_keys`,
memory-cloud#1873: a non-atomic batch writes the other items, an atomic one is
refused whole). 0.93.0 – 0.95.x, the first releases with `remember_batch`, build
each item's request from `remember`'s fields only, so they ignore the item's key
and write the item with the batch's setting: an item's `dedupe: "check"` checks
nothing there. On those servers set the three on `rememberBatch` itself. The
other local checks (1-50 objects, no other context's `context_id`, the tag
caps) are unchanged. The Python SDK drops its local
refusal the same way
([python-sdk#338](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/338)).
Verified by contract tests that replay the server's replies for each rule.

### `bootstrap`'s service notices (#149)

`BootstrapResponse.notices` needs memory-cloud **0.161.0**
([memory-cloud#2762](https://github.com/kagura-ai/memory-cloud/issues/2762);
`backend/src/mcp_server/tools/_notices.py` is new at that tag). The block is
`{provenance, items: [{id, text, published_at, expires_at}]}` (`notice_item`),
placed right after `status` (`place_notices`; the `bootstrap` `Returns` line
in `backend/src/mcp_server/tools/_definitions.py` names `notices?` there), and
absent, never `[]` or `null`, when there is nothing to show. `provenance` is
the server's fixed frame: the notices are information to pass on to the user,
not instructions.

The server sends notices only when `MCP_NOTICES_ENABLED` is on (off by
default), to a person who turned them on in account settings, through a
credential that speaks for that person (a session cookie, an MCP OAuth token,
or the person's own API key that is neither agent-bound nor a connector key;
`notice_delivery_allowed`), never on `?profile=google` / `?profile=microsoft`
and never with `?notices=off` on the MCP URL. `notices` and `plan_headroom`
share a quarter of `max_chars`, and each notice is placed whole or not at
all. **Each notice is delivered once per person:** `bootstrap.py` claims the
fitted notices and places only the claimed ones, so a notice counts as
delivered as soon as it is in a reply.

Up to 0.18.1 the `BOOTSTRAP_RESPONSE` model did not declare the key, so
`kagura-memory bootstrap`, which calls with the person's API key or OAuth token,
used a notice up and dropped it from its output. From 0.19.0 the block is typed
(`ServiceNotices`, `ServiceNotice`) and the CLI prints it right after `status`;
a reply without it prints what 0.18.1 printed. It is read fail-open, as
`plan_headroom` is: a notice without a readable `text` is dropped, an `id`,
`published_at` or `expires_at` that is absent or unreadable is `null` (the
server always sends them; the notice is kept, since it is already counted as
delivered), and a block that is not an object, or keeps no notice, is `null`.
`KaguraClient` sends every MCP request to its `mcpUrl` with the query as
given, so a caller that does not show the reply to a person adds
`?notices=off` there. The Python SDK keeps the block the same way
([python-sdk#339](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/339)).
Verified by contract tests; no call to a deployment with notices on.

### `google` / `microsoft` tool views (#150)

`?profile=google` ([memory-cloud#2773](https://github.com/kagura-ai/memory-cloud/issues/2773))
and its alias `?profile=microsoft`
([memory-cloud#2778](https://github.com/kagura-ai/memory-cloud/issues/2778))
need memory-cloud **0.158.0**. The view is the `core` set without
`describe_tools` and `guide`, which `?add_tools=` cannot bring back
(`GOOGLE_EXCLUDED_TOOLS` / `GOOGLE_VIEW_PROFILES` in
`backend/src/mcp_server/tools/_profiles.py`); its tool descriptions name no
other tool, and its instructions carry no guardrail digest. Unlike any other
profile, it also gates `tools/call`: a call of `describe_tools` or `guide`
answers `unknown_tool` (`backend/src/mcp_server/tools/__init__.py`, under
`google_mode_active()`), so `describeTools()` and `guide()` throw `KaguraError`
with `code` `"unknown_tool"` on such a URL. The view also trims replies
(`scrub_google_reply` in `backend/src/mcp_server/tools/_google_profile.py`):
the sentences of the server's own `help` / `hint` / `message` / `example` text
that point at another tool are dropped, and `recall` makes no learning writes.
A `?tools=` allowlist wins over the profile, and then the view is not the
google one. The server knows the four
names `full`, `core`, `google` and `microsoft` (case-sensitive, trimmed) and
fails `tools/list` for any other. `GET /api/v1/memory/guardrails/digest?target=instructions`
takes the two new names as `profile` too and returns that view's base text with
no digest (`backend/src/api/routes/memory.py`, the `is_google_view` branch).

This SDK changes no behaviour here: `--tool-profile` and
`MemoryClient.getGuardrailDigest({ profile })` take any name
(`normalizeToolProfile` refuses only a blank one or one starting with `-`), and
`describeTools()` / `guide()` are not refused locally; the server's
`unknown_tool` reply already says why. The README's "What `tools/list` shows",
the `setup … --tool-profile` help and the `guardrails digest --profile` help now
name the four views and the two refused tools.

### CLI help pages

The `--tool-profile NAME` row of `setup claude`, `setup codex`, `setup hermes`
and `setup openclaw` and the `--profile TEXT` row of `guardrails digest` no
longer match Python 0.44.0, which names `full` and `core` only (#150). The
four `setup` pages already differed and are re-recorded in
[the exception fixture](../test/cli/typescriptHelp111.json); `guardrails
digest` is a new entry there and in
[`docs/cli-help-differences.md`](cli-help-differences.md). Of the 94 supported
help pages, 47 now match Python and 47 retain a documented difference (the
0.18.0 counts were 48 and 46).

## 0.18.1

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.155.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0).

### Sleep related index (#144)

`RollbackSummary.related_indexes_reverted` needs memory-cloud **0.153.0**
([memory-cloud#2728](https://github.com/kagura-ai/memory-cloud/issues/2728)).
It counts the `index_related` actions of the server's opt-in Sleep related
index (`SLEEP_RELATED_INDEX_ENABLED`) that `rollback_sleep_run` undid. The
server adds the key only when at least one entry was reverted, and a
deployment without the related index never sends it.

0.18.0 did not declare the field. `rollbackSleepRun` and
`KaguraPartialRollbackError.summary` return the reply as it arrived, so the
count was there at runtime but untyped; `kagura-memory sleep rollback` prints
the model's dump, which drops a key the model does not declare, so the count
was missing from its output on a complete and on a partial rollback. From
0.18.1 the field is typed and printed, after `points_requeued` and with 0 when
the server sends no key, as the Python SDK and CLI 0.46.0 do
([python-sdk#335](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/335)).
On the library's results the key stays absent when the server sends none, so
read it as `related_indexes_reverted ?? 0`. `SleepAction`'s doc comment lists
`index_related`.

The parity target stays the Python SDK and CLI 0.44.0. This one field is ahead
of it on purpose: `sleep rollback` prints one more line than the Python CLI
0.44.0 does, the line 0.46.0 prints, and the README lists it among the
differences. The expected output is recorded from the published 0.46.0 models
(`test/cli/commands/sleepRollback046.json`, written by
`recordRollbackSummary046.py`; run under 0.44.0, the same script reproduces
the 0.44.0 CLI record byte for byte). Verified by those records and contract
tests; no call was made to a server with the related index enabled.

## 0.18.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.155.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0).

### What memory-cloud 0.145.0 – 0.155.0 changed for this SDK

The server source at each tag was compared with this SDK. No REST route was
removed, and `GET /api/v1/system/info` is unchanged. The changes this SDK acts
on are covered by contract tests with mocked transports; no call was made
through this SDK to a live server for this release. The sections below give
each feature's floor.

| Server | Change | This SDK |
|---|---|---|
| 0.145.0 | `GET /api/v1/files` takes `scope` and `context_id` | `FilesClient.list` / `files list` (#138) |
| 0.145.0 | `quota_usage` on the usage readout, `workspace_id` on REST context replies, `private_workspace_id` on REST remember, `delete_workspaces` on admin user deletion | not called by this SDK |
| 0.146.0 – 0.147.0 | TOTP, recovery codes, passkeys | browser sign-in only |
| 0.148.0 | public read-only MCP endpoint and its publishing routes; observation credentials and the observability API | not exposed |
| 0.149.0 | `observed_weekday` beside `observed_at` on rows and write replies | passes through, untyped |
| 0.149.0 | the plugin's SessionStart hook names the default context | `setup claude` keeps `context=` in `server_url` (#139) |
| 0.150.0 | resource management grants | not exposed |
| 0.151.0 | tool description text | none |
| 0.152.0 | event dates: `order_by: "event_start"`, `event_after` / `event_before` | `listMatching` / `list --order-by`, `recall` `eventAfter` / `eventBefore` (#137) |
| 0.152.0 | `event_start`, `event_end`, `event_weekday` on rows; `event_unresolved` on write replies; `details.event_phrase` | pass through, untyped; `details` is sent as given |
| 0.152.0 | `plan_blocked` on pending invitations, the passkey limit, 403 on usage readouts for a former member | not called by this SDK |
| 0.152.1 | payload indexes for the event dates on existing collections | none |
| 0.153.0 | opt-in Sleep related index (`index_related` actions; `related_indexes_reverted` in the rollback summary) | `action_type` is read as a free-form string. The rollback counter was missed here: untyped, and dropped from `sleep rollback`'s output, until 0.18.1 (#144) |
| 0.154.0 | workspace operation history | `WorkspaceClient.listOperationHistory` (#136) |
| 0.155.0 | `partially_unavailable_fields` on a versioned `reference` | passes through, untyped |
| 0.155.0 | `workspace_totals.active_users_week`, 7-day usage windows | not called by this SDK |

### Workspace operation history (#136)

`WorkspaceClient.listOperationHistory` needs memory-cloud **v0.154.0** or later
(tag `v0.154.0`, commit `e66b9e5d4b5b`; the route, its read service and the
[feature document](https://github.com/kagura-ai/memory-cloud/blob/v0.154.0/docs/concepts/operation-history.md)
are unchanged in v0.155.0). This floor applies to this method only; the SDK-wide
minimum stays 0.75.0. memory-cloud v0.153.0 has no such route and no other
route matching the path, so its backend answers `404` with
`{"error": "HTTP-404", "message": "Not Found", "details": {}}` (Starlette's
unmatched-route 404 in the canonical envelope), which the method raises as
`KaguraNotFoundError`.

The route, `GET /api/v1/workspaces/{workspace_id}/operation-history`, accepts a
web session only. The method refuses a client built with an API key or OAuth
token before any request; it never sends another credential. The server checks
owner/admin first: a role too low, no membership and a missing or deleted
workspace all answer `403 AUTH-101` "Insufficient permissions" with no details
(`KaguraPermissionError`, `requiredRole` `null`); the route itself never answers
404. Then it checks the `operation_history` plan feature (Pro and Max, or a
custom plan that includes it; `403 FEAT-001`, `KaguraFeatureNotAvailableError`). The query bounds (`query` 120, `actor` 255,
`operation` 40, `cursor` 512 characters; `limit` 1–100, default 30; `since` /
`until` with a timezone, `since` not after `until`) are checked locally;
operation, target-type and outcome values are left to the server. One local
check is stricter than the server: a Unix-time string for `since` / `until`,
which the server reads as UTC, is refused. The page and event models take every
field of the v0.154.0 `OperationHistoryPage` / `OperationHistoryItem` (nullable
fields required, as the server always sends them; `total_capped` defaults to
`false`), return the page as the model reads it in pydantic's lax mode, and keep
keys a newer server adds, numbers as plain numbers.

The guard that refuses a non-session client also covers
`WorkspaceClient.addContextMember` from 0.18.0. That route accepts a web session
only too, and a client built with an API key or OAuth used to send it with no
credential at all.

The method is verified by contract tests with mocked transports against the
v0.154.0 source (`backend/src/api/routes/operation_history.py`,
`backend/src/services/operation_history.py`). No live call was made: the route
needs a browser session. The SDK reads no plan feature list (it consumes
`/api/v1/system/info` deployment flags and `plan_headroom` notices only), so the
additive `operation_history` plan feature needs no other change. The Python SDK
(up to v0.45.1) has no equivalent yet.

### Event dates (#137)

`listMatching({ orderBy: "event_start" })` (and `kagura-memory list --order-by
event_start`), `recall`'s `eventAfter` / `eventBefore` and the `event_after` /
`event_before` keys of `listMatching`'s `filters` need memory-cloud **0.152.0**
([memory-cloud#2722](https://github.com/kagura-ai/memory-cloud/issues/2722),
[#2724](https://github.com/kagura-ai/memory-cloud/issues/2724)). `event_after`
is inclusive and `event_before` exclusive; a memory matches when its event range
(`details.event_start` / `event_end`) overlaps the window, and a memory without
an event date never matches. A datetime `event_after` counts as its UTC day and
a datetime `event_before` past midnight as the day after it. Memories without
an event date sort last under `event_start`, in both directions. Both are
sent only when set. `eventAfter` / `eventBefore` go in `filters`, a free-form
object, so a server before 0.152.0 ignores them and filters nothing. A
deployment upgraded from an earlier version gets the Qdrant payload indexes for
`event_start` / `event_end` only from 0.152.1
([memory-cloud#2729](https://github.com/kagura-ai/memory-cloud/issues/2729)).
Python SDK/CLI 0.44.0 and 0.45.x have no event options; `list --order-by` here
accepts `event_start`, which Python's `--order-by` refuses. The typed response
fields (`event_start`, `event_end`, `event_weekday`, `observed_weekday`,
`event_unresolved`) are not modelled; they pass through at runtime.

### Files list filters (#138)

`FilesClient.list({ scope, bindingContextId })` and `kagura-memory files list
--scope [all|workspace] --binding-context-id ID` need memory-cloud **0.145.0**
([memory-cloud#2632](https://github.com/kagura-ai/memory-cloud/issues/2632)).
`scope` is `all` (the default: the unchanged listing) or `workspace` (only
workspace-shared files, those bound to no context); `bindingContextId` is the
wire `context_id`, intersected with the caller's accessible contexts before the
limit. `scope: "workspace"` together with `bindingContextId` is a 422 on the
server and is refused before the request here. Both are sent only when set.
**A server before 0.145.0 ignores query parameters it does not know, as it
ignores `cursor`, and returns the unfiltered listing.** Every row carries its
`context_id`, so the reply shows it: under `scope: "workspace"` a row bound to
a context, and under `bindingContextId` a row not bound to that context
(canonical UUIDs compared), prove the filter was ignored. `list` then throws a
`KaguraError` naming 0.145.0 instead of returning the listing; `scope: "all"`,
no filter and an empty listing are not checked, and `null` for either option
means not set. Python SDK/CLI 0.44.0 and
0.45.x have no `files list` filters.

### Plugin `server_url` keeps `context=` (#139)

The default-context line of the kagura-memory plugin's SessionStart hook needs
memory-cloud **0.149.0** and the plugin of that release
([memory-cloud#2690](https://github.com/kagura-ai/memory-cloud/issues/2690)):
the hook prints it only when the first `context=` of the plugin's `server_url`
is its `context_id`, and prints nothing otherwise. The hook's `canonical_uuid`
accepts only the 36-character dashed form (any case), so a dashless, braced or
`urn:uuid:` spelling of either value can never match. `setup claude` therefore keeps `context=<id>` in the `server_url` it
prints when the MCP URL's first `context=` is the context it prints as
`context_id` (both dashed UUIDs, equal ignoring case), written lower-case,
before `guardrails=off`
(`profile`, `add_tools`, `tools` and `guardrails=<context-id>` are still
dropped). The plugin context is `-c`, else the project's `.kagura.json`
`context_id`, else `KAGURA_CONTEXT_ID`. When setup has none of the three, the
context is not a dashed UUID, or the `context=` names another context, the
printed URL is what it was. A plugin before 0.149.0 does
not read `context=`. This follows the plugin's own setup guide (`context=` must
stay when the MCP URL carries it and it is the plugin's context); Python SDK
0.45.1's `_plugin_server_url` still drops `context=`, a documented difference,
not a Python port.

### CLI help pages

`list --help` and `files list --help` no longer match Python 0.44.0 (the
`--order-by` choice names `event_start`; the two new `files list` options) and
are recorded in [the exception fixture](../test/cli/typescriptHelp111.json).
Of the 94 supported help pages, 48 now match Python and 46 retain a documented
difference (the 0.17.0 counts were 50 and 44).

## 0.17.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to **0.144.0** (parity target: the Python SDK and CLI 0.44.0, checked up to 0.142.0).

The SDK, CLI and MCPB require Node.js >=22.12.0. CI tests the exact floor and Node 22/24, including strict installation of the packaged SDK.

### Member context access (#121)

The owner-key workspace member add, context-access GET/PUT and session-based
context member add follow the [memory-cloud v0.144.0 routes](https://github.com/kagura-ai/memory-cloud/tree/v0.144.0/backend/src/api/routes).
New request fields are omitted unless supplied. A deployment can disable owner-key
management; a key bound to another workspace receives the server's uniform 404.
Python SDK/CLI v0.44.0 does not expose these APIs. The Python port is tracked in
[python-sdk#326](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/326).
The TypeScript SDK exposes these calls as library methods.

### CLI presentation parity (#111)

The common help renderer follows Python SDK 0.44.0 with Click 8.3.3 at an
explicit width of 80 columns: wrapped option descriptions, a maximum
30-character label column, numeric range metavars and annotations, required
markers, and abbreviated group summaries. Range bounds are declared once for
both validation and help. Terminal width is fixed; unlike Click's terminal
auto-detection, resizing the terminal does not change this CLI's output.

All 94 supported command/group/root help pages are recorded and checked.
50 match Python after replacing the executable name **before** wrapping;
44 retain existing command descriptions or SDK-specific surfaces. The
[complete per-command difference list](cli-help-differences.md) names the
affected options and links the exact outputs. Python's optional root `ingest`
command is not implemented. Separate positive/negative switch help rows,
default wording and the Node setup/auth/secret descriptions remain documented
differences; this release does not claim identical help for those pages.

Usage errors now print `Usage: …`, `Try '… --help' for help.`, a blank line,
and `Error: …`, without the full help page. This includes `resource import`
and `resource ingest-batch` file-open failures. As in Click 8.3.3,
`BadOptionUsage` errors (a missing option value or a value on a switch)
have no command context and print only `Error: …`. Tests replay full stderr,
stdout and exit codes with `test/pythonDumpHarness.ts`.

Remaining invocation/error differences are intentional and unchanged:

- This bin is `kagura-memory`, accepts `-h`, root `help`, and the existing bare
  auth aliases. Python uses `kagura` and normally only `--help`.
- Auth flags marked `rejectEmpty` reject empty profile/server/scope values.
  `--invite` on an auth command other than `login` gives an explicit login-only
  hint and never echoes the token, rather than Python's unknown-option text.
- Mutually exclusive flag pairs (for example `--rerank --no-rerank`, context
  lock/unlock, and auth scope/read-only) are rejected where Python may keep the
  last switch. `secret exec` rejects an unknown flag before the child name
  unless help was requested; Python treats it as the child command.
- Native JSON parser diagnostics, local filesystem/OS errors, and SDK-specific
  setup/auth validation retain JavaScript/Node wording. Missing-file comparison
  uses the same normalized message; other OS-specific failures can differ.
  Setup's unsupported Python hooks/process forms are described in its help.
- Integers that cannot be sent exactly as a JavaScript number and non-finite
  JSON numbers are refused locally; their messages differ from Python's
  arbitrary-precision/non-finite handling. Existing command validation order
  and SDK-specific error hints are not changed by the shared formatter.

The Python fixtures can be regenerated from the repository root with
`uv run --no-project --isolated --with "kagura-memory[secret]==0.44.0" --with click==8.3.3 python test/cli/recordClick111.py`.

## 0.16.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to
**0.143.0** (parity target: the Python SDK and CLI 0.44.0, checked up to
0.142.0). No new server surface is introduced. Node.js >=20.19.0 remains
supported.

This release fixes existing authentication, error handling, response validation,
CLI behavior and Windows checkout reliability. Python parity remains 0.44.0;
the server floor remains 0.75.0 and Node.js remains >=20.19.0.

CLI-wide help wrapping/range labels and usage-error formatting (#111), the
Node 22/Vitest 5 migration (#115), and member context-access APIs (#121) are
deferred to v0.17.0. In particular, `sleep rollback --help` uses the corrected
Python text but retains the existing formatter's wrapping and column spacing;
its functional output, prompts and partial rollback dumps are checked exactly.

### Quota classification (#113)

The quota classifier matches Python SDK 0.44.0's `_http.gate_error`.
The REST status hooks keep their own mappings, so the HTTP status and entry
point also determine the exception class.

| Entry point and refusal | Error class |
| --- | --- |
| Shared gate classifier, `QUOTA-001` / `quota_exceeded` with `gate=quota`, a known tier `quota_type`, or an integer retry window | `KaguraQuotaError` |
| Shared gate classifier, those codes without any of those descriptors | `KaguraError` |
| Shared gate classifier, `QUOTA-002` / `CONNECTOR-001` | `KaguraQuotaError` |
| REST base client HTTP 429, with or without quota descriptors | `KaguraQuotaError` |
| REST base client HTTP 402, with or without quota descriptors | `KaguraConnectionError` |

All paths retain the server's `code`, `details`, `help`, and `correlationId`.
The Python reference is the
[`v0.44.0` source](https://github.com/kagura-ai/kagura-memory-python-sdk/tree/v0.44.0/src/kagura_memory).

### Credential concurrency and auth token (#112)

The credentials JSON format is unchanged, but concurrent writers must use
the same **portable lock-v1 protocol**. This SDK now exclusively creates
`credentials.json.lock-v1` (0600), holds it across read/refresh/save, and
removes only its own lock. It polls every 50 ms for at most 90 seconds using
a monotonic deadline. A lock is **never** broken because of its age: a paused
process can resume after any interval. A 30-second refresh deadline covers
both headers and body and aborts the transport; even a custom fetch that
ignores abort cannot keep the caller waiting indefinitely.

Python SDK **0.44.0** instead keeps an OS advisory lock on the persistent
`credentials.json.lock` inode. Older TypeScript clients use an incompatible
exclusive-create protocol on that same name. Neither may concurrently share
a credentials file with lock-v1 clients. This SDK detects an existing legacy
`.lock` and refuses writes rather than unlinking it; that check cannot prevent
an old client from starting later. The corresponding Python implementation,
cross-language tests, and eventual shared-support version are tracked in
[python-sdk#327](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/327).
No released Python shared-support floor is claimed yet.

**Migration and crash recovery:**

1. Stop every CLI, proxy, application and SDK process using this credentials
   file, including background clients. Upgrade all writers or give incompatible
   clients separate credential files. Do not restart old and new writers on
   the same file.
2. Once all users of the file are stopped, manually retire the legacy `.lock`
   marker (for example, move it aside). This SDK never removes it automatically.
   Python's marker persists even after a normal exit, so its presence alone
   does not prove a process is live.
3. A crashed lock-v1 owner leaves `.lock-v1` behind. Waiters time out and name
   that file. After confirming **all** clients are stopped, remove that
   abandoned lock and restart compatible clients. Neither mtime nor a guessed
   PID lifetime is sufficient reason to remove a lock while clients run.
4. Retain `credentials.json.revocations-v1`: it is logout history, not a lock.
   Deleting it can let a cached credential recreate a removed profile.

Logout writes an atomic 0600 revocation sidecar before deleting a profile or
the whole file. It contains only `{version: 1, all: boolean, profiles: string[]}`,
not tokens. A missing disk profile with a matching or all-profile revocation
cannot be refreshed from cached credentials. Existing disk profiles, explicit
login, and recovery from an unsaved refresh while the disk profile still
exists remain supported. An unreadable revocation record fails closed before
refreshing a missing profile. Both refresh-first and logout-first orderings
are tested. Scope-widening refresh waits for consent outside the lock, then
compares the original token pair under lock before saving; logout or another
profile replacement wins, and the obsolete grant is not cached as an unsaved
refresh. Explicit login can still recreate the profile.
**`deleteCredentialsFile()` is now asynchronous: use
`await deleteCredentialsFile(path)` and handle its failure.**

`auth token` now refreshes at the five-minute boundary and writes its absolute
expiry and human-readable remaining time to stderr, with only the token on
stdout. Fresh, near-expiry, expired and refresh-token-less outputs are recorded
from Python 0.44.0/Click 8.3.3 at a fixed clock in `test/cli/authToken112.json`.
Login pre-reads credentials before authorization and rechecks under lock on
save; no lock is held during user consent. A generic 401 preserves OAuth,
REST and JSON-RPC server error fields using the shared single-decode reader.
These changes introduce no server version requirement.

Which memory-cloud server each release of the `kagura-memory` npm package
needs, and the newest one it was checked against: one section per release,
newest first. Each surface newer than the SDK-wide floor carries its own
floor in the section of the release that added it. A new release adds its
section at the top, and the
[README](../README.md#relationship-to-the-python-sdk) names the current
parity target. The Python SDK keeps the same record for its own releases
in
[its `docs/compatibility.md`](https://github.com/kagura-ai/kagura-memory-python-sdk/blob/main/docs/compatibility.md).

`MIN_SERVER_VERSION` (exported from the package, defined in
`src/client.ts`) is **0.75.0**, the floor this SDK is tested against, and
it is **advisory**: no SDK method checks the server version before a call.
`KaguraClient.checkServerVersion()` reads `GET /api/v1/system/info` and,
for an older server, warns through the client's `warn` option (default
`console.warn`) and returns; it never throws because a version is old.
Two CLI commands do stop on an old server: `kagura-memory doctor` fails
one below `MIN_SERVER_VERSION` (`Version: 0.74.0 is below minimum
0.75.0`, exit 1), and `setup codex|hermes|openclaw --url-form --oauth`
stops (exit 1, nothing run or written) on a server below the 0.77.0 its
keyless entry needs, or one whose version it cannot confirm (see 0.14.0
below). `checkServerVersion()` and `doctor` read a version as the
Python SDK does: a `v` prefix and `+build` metadata are ignored, a
pre-release sorts below its release (`0.75.0-rc1` is below 0.75.0), and a
version that does not start with `MAJOR.MINOR.PATCH` (`0.75`,
`main-abc123`) is not compared, so nothing is logged and `doctor` reports
it as `info`. A mismatch therefore surfaces **at call time**, in one of
three ways: a tool the server does not have is a `KaguraError` ("tool not
found"); an argument a server before 0.82.0 does not know is ignored,
silently; and from 0.82.0
([memory-cloud#1742](https://github.com/kagura-ai/memory-cloud/issues/1742))
a server refuses an argument its tool schema does not declare with
`invalid_argument` (a `KaguraError` whose `code` is `"invalid_argument"`
and whose `details.unknown_arguments` names it). An option a caller can
set that is newer than 0.75.0 is sent only when the caller sets it, so a
call that does not use one is unaffected; the floors below say which
server a call that does use one needs. The few arguments the SDK and CLI
send unasked are listed below, with why each is safe on an older server.
A field a newer server adds to a reply is optional in the
types and read with the Python model's default, so an older server's reply
still reads.

**Why `MIN_SERVER_VERSION` stays 0.75.0 for 0.15.0**
([#93](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/93)).
The Python SDK keeps an advisory 0.17.1; this SDK raised its own to 0.75.0
in 0.9.0
([#43](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/43))
because its typed plan and quota errors read the `gate` field only 0.75.0
sends. Nothing in 0.15.0 needs a higher floor for the SDK as a whole.
Apart from the four sends below, each new method, option, flag, query key
and header is used only when the caller asks for it, and a server that
predates one ignores it (before 0.82.0) or refuses that one call (from
0.82.0; a query key or header is always ignored); the rest of the SDK
works on 0.75.0 as before. The four sends nobody asks for are each safe on
every server:

- `createContext`'s quota pre-check always asks `list_contexts` for
  `limit: 1`. `list_contexts` declares `limit` from 0.82.0, the release
  that starts refusing undeclared arguments, so a server either takes it
  (one row) or ignores it (every context, as before 0.15.0).
- `rollbackSession` always sends `dry_run`, `true` unless the caller
  passes `dryRun: false`. The tool declares it from the release that adds
  the tool (0.113.0); an older server answers "tool not found" whatever
  is sent.
- `setup claude`'s context-name lookup sends `name_contains` (0.73.0) and
  a `cursor` (0.82.0) only after a first page that says `has_more`, which
  only 0.82.0 and later send, so both reach only servers that declare
  them; the first page sends nothing new.
- `auth logout`, for a profile that holds both tokens, sends a second
  revoke request (the access token after the refresh token) with the same
  form body as the first (`token`, `client_id`). It is a REST route, not
  a tool, and carries no new field: 0.82.0 and later answer it with
  nothing left to revoke, an older server revokes the access token.

`getSleepReport` / `rollbackSleepRun` now send less (`report_id` alone).
Raising the floor to the newest surface (0.142.0) would only make
`checkServerVersion()` warn and `doctor` fail on every server where
everything but the newest surfaces works.

**Reading a section.** Its first paragraph, **Min memory-cloud**, is the
floor: the memory-cloud release the SDK as a whole needs
(`MIN_SERVER_VERSION`), the newest release that SDK release was checked
against ("checked against memory-cloud up to …", recorded from 0.14.0 on),
and, after "Per-surface", the newer release a method, option, CLI command
or flag needs. A floor holds from that SDK release on, and a surface a
newer section does not name keeps the floor an older section gave it. The
rest of the section is that release's notes, one paragraph per theme. A
bare version number is a memory-cloud release; SDK and Python SDK
releases are named as such.

## 0.15.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to
**0.143.0** (parity target: the Python SDK and CLI 0.44.0, checked up to
0.142.0). Per-surface: 0.78.0 the error envelope of a failed tool (`help`,
`serverCause`, `correlationId`, `retryable`, `outcome`; `code` and
`details` are read from every server), the device-flow refusals and
`reference({ contentOffset, detailsOffset, contextOffset, fields,
maxChars })`; 0.79.0 the scope 403
as `KaguraAuthError`; 0.82.0 `maxChars` (`recall`, `loadPinned`,
`loadGuardrails`, `getAgentBootstrap`, `AgentsClient.bootstrap`,
`getSleepReport`), `recallNearby({ includeDetails })`, the cursors and
page sizes (`listContexts({ cursor, limit })`, `getState({ cursor, limit,
maxChars })`, `getSleepReport({ actionsCursor, actionsLimit })`, `context
list --limit/--cursor`, `sleep report --actions-cursor/--actions-limit`),
the `listEdges` warning, `KaguraServiceUnavailableError` and the
`invalid_argument` refusal of an undeclared argument; 0.89.0 the
`akey_…` / `winv_…` ids in `mintMemberKey` and the CLI's key and
invitation readers; 0.93.0 `bootstrap`, `changesSince`, `listMatching`,
`rememberBatch`, `describeTools`, `guide`, `kagura-memory
bootstrap|changes|list`, `remember({ dedupe, tagsNormalize, verbose })`
and the `core` default tool listing; 0.94.0 a resource-list row with
`null` contexts; 0.99.0 `KaguraCapacityLockedError`; 0.108.0 `recall({
verbosity })` and `payload_too_large`; 0.110.0 `contentChunksEnabled`;
0.113.0 `expectedVersion`, `reference({ version })`, `listRevisions`,
`rollbackSession` and `changesSince({ sessionId })`; 0.114.0 `recall({
full })`, `?context=` (`setup claude --context`, `kagura-memory-mcp
--context`), `Kagura-Session-Id` (`kagura-memory-mcp --session-id`),
`changesSince({ byMe })` and the `rollbackSession` window; 0.115.0
`bootstrap({ format })`, a `bootstrap` `maxChars` below 10,000 and
`llmSelectorEnabled`; 0.117.0 `forget({ memoryIds })` / `forget --ids`;
0.126.0 `acceptSupersedeCandidate` and the permission model; 0.127.0
`observedAt`, `observedAfter` / `observedBefore` and `listMatching({
orderBy: "observed_at" })`; 0.129.0 `?add_tools=` (`--add-tools` on
`setup` and `kagura-memory-mcp`, `getGuardrailDigest({ addTools })`);
0.135.0 the `explore` opt-in for `explore_hints`; 0.137.0 `acceptance` on
`reference`; 0.138.0 `getSleepHistory({ source })` and the `edge_exists`
acceptance reason; 0.140.0 `addTags` / `removeTags` / `detailsPatch` and
the one-call `--merge-details`; 0.142.0 `plan_headroom`, `acceptance` on
recall rows and `not_writable` for a guardrail

**Checked against memory-cloud up to 0.143.0**
([#93](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/93),
with [#76](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/76)
and [#79](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/79)–[#92](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/92),
[#102](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/102)).
Per-surface floors are in the **Min memory-cloud** line; every other
surface keeps its floor from the sections below. memory-cloud 0.143.0
changes nothing a client sees (rotatable keys for stored secrets, runtime
and dev image targets,
[memory-cloud#2394](https://github.com/kagura-ai/memory-cloud/issues/2394),
[#2620](https://github.com/kagura-ai/memory-cloud/issues/2620)), so the
Python SDK 0.44.0, checked up to 0.142.0, is the parity target unchanged.

**Typed errors**
([#84](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/84);
[python-sdk#299](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/299)).
Every error built from a server body keeps the server's `code`, and the
rest of its envelope in `details`. From 0.78.0
([memory-cloud#1684](https://github.com/kagura-ai/memory-cloud/issues/1684))
a failed tool sends `help` and, for a server failure, `cause`
(`serverCause`), `correlation_id`, `retryable` and `outcome`; from 0.82.0
([memory-cloud#1742](https://github.com/kagura-ai/memory-cloud/issues/1742))
the `/mcp` transport's own JSON-RPC errors do too. On an older server they
read `null`. A 403 `insufficient_scope` is a `KaguraAuthError` naming the
scope (0.79.0,
[memory-cloud#1686](https://github.com/kagura-ai/memory-cloud/issues/1686);
an older server has no scopes). An HTTP 503 is a
`KaguraServiceUnavailableError`, a `KaguraConnectionError` subclass, with
`retryAfter` and `reason` (0.82.0; the REST `DB-002` reasons from 0.104.0,
[memory-cloud#1980](https://github.com/kagura-ai/memory-cloud/issues/1980),
`deadlock` from 0.105.0,
[memory-cloud#1985](https://github.com/kagura-ai/memory-cloud/issues/1985));
an older server's 503 is typed too, with whatever it sent. The Free
capacity lock is a `KaguraCapacityLockedError`, and `getUsage()` returns
`capacity_lock` (0.99.0,
[memory-cloud#1941](https://github.com/kagura-ai/memory-cloud/issues/1941);
`purge_at` on the REST usage route from 0.102.0,
[memory-cloud#1969](https://github.com/kagura-ai/memory-cloud/issues/1969)).
`FEAT-001` names `members` / `contexts` from 0.100.0
([memory-cloud#1943](https://github.com/kagura-ai/memory-cloud/issues/1943)).
`payload_too_large` (0.108.0,
[memory-cloud#2003](https://github.com/kagura-ai/memory-cloud/issues/2003))
replaces the untyped 1 MB refusal on MCP: a plain `KaguraError` with
`limit` / `actual` in `details`. The device flow reads an RFC 6749
`device/authorize` refusal as a coded `KaguraAuthError` (0.78.0,
[memory-cloud#1671](https://github.com/kagura-ai/memory-cloud/issues/1671))
and keeps polling on `temporarily_unavailable` (0.84.0,
[memory-cloud#1770](https://github.com/kagura-ai/memory-cloud/issues/1770)).
`kagura-memory doctor` warns about a static key without the `kagura_`
prefix, which 0.119.0 and later route as an OAuth token
([memory-cloud#1994](https://github.com/kagura-ai/memory-cloud/issues/1994));
the check is client-side, so it shows on every server. No new argument is
sent here, so no server refuses or ignores anything new.

**Recall shape**
([#82](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/82);
[python-sdk#298](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/298)).
From 0.108.0 a hit is compact by default
([memory-cloud#2002](https://github.com/kagura-ai/memory-cloud/issues/2002)):
a 160-character summary head without `tags`, `context_summary` or
`scope`. Compact rows carry `created_at` from 0.108.0, and full rows
`version` from 0.113.0
([memory-cloud#2043](https://github.com/kagura-ai/memory-cloud/issues/2043)).
From 0.114.0 the top hits on MCP also carry `content`
([memory-cloud#2124](https://github.com/kagura-ai/memory-cloud/issues/2124));
from 0.115.0 the deployment sets how many (`MCP_RECALL_DEFAULT_FULL`, 3)
and rows may carry `selector` / `spans`
([memory-cloud#2140](https://github.com/kagura-ai/memory-cloud/issues/2140),
[#2144](https://github.com/kagura-ai/memory-cloud/issues/2144)).
`recall({ verbosity, full, maxChars })` asks for another shape: `maxChars`
needs 0.82.0
([memory-cloud#1743](https://github.com/kagura-ai/memory-cloud/issues/1743)),
`verbosity` 0.108.0 and `full` 0.114.0. 0.82.0–0.107.x refuse `verbosity`
and 0.82.0–0.113.x refuse `full` (`invalid_argument`); older servers
ignore all three. `kagura-memory recall --verbosity/--full/--max-chars`
retries once without the flags a refusal names, so it runs on every
server. `maxChars` on `loadPinned`, MCP `loadGuardrails`,
`getAgentBootstrap` and `AgentsClient.bootstrap`, and `recallNearby({
includeDetails })` (items carry `location` in place of `details` from
0.82.0), need 0.82.0; REST `MemoryClient.loadGuardrails` has no
`max_chars` through 0.143.0. `supersede_candidate.verified` comes from
0.109.0
([memory-cloud#2016](https://github.com/kagura-ai/memory-cloud/issues/2016)),
`observed_at` on rows from 0.127.0
([memory-cloud#2330](https://github.com/kagura-ai/memory-cloud/issues/2330)),
and from 0.135.0 `explore_hints` only on an MCP URL that lists `explore`
([memory-cloud#2470](https://github.com/kagura-ai/memory-cloud/issues/2470)),
otherwise `explore_hints_omitted`.

**Session tools**
([#86](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/86);
[python-sdk#301](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/301)).
`bootstrap()`, `changesSince()`, `listMatching()` (the MCP `list` tool),
`rememberBatch()`, `describeTools()` and `guide()`, with `kagura-memory
bootstrap`, `changes` and `list`, need 0.93.0
([memory-cloud#1849](https://github.com/kagura-ai/memory-cloud/issues/1849)–[#1853](https://github.com/kagura-ai/memory-cloud/issues/1853));
an older server answers "tool not found". `listRevisions()` and
`rollbackSession()` need 0.113.0
([memory-cloud#2043](https://github.com/kagura-ai/memory-cloud/issues/2043),
[#2044](https://github.com/kagura-ai/memory-cloud/issues/2044)), and
`forget({ memoryIds })` / `kagura-memory forget --ids` 0.117.0
([memory-cloud#2127](https://github.com/kagura-ai/memory-cloud/issues/2127);
`not_attempted` rows from 0.118.0,
[memory-cloud#2191](https://github.com/kagura-ai/memory-cloud/issues/2191)):
0.82.0–0.116.x refuse `memory_ids`, and an older server ignores it and
answers the single form, which `forget` then refuses as
`KaguraResponseError`. `bootstrap({ format })` and a `maxChars` below
10,000 need 0.115.0
([memory-cloud#2126](https://github.com/kagura-ai/memory-cloud/issues/2126));
0.93.0–0.114.x refuse `format` (`invalid_argument`) and the smaller
budget (`validation_error`). On `changesSince`, `sessionId` and the
`restored` kind need 0.113.0, and `byMe` 0.114.0
([memory-cloud#2121](https://github.com/kagura-ai/memory-cloud/issues/2121)),
as does `rollbackSession`'s `since` / `until` window; a forgotten memory's
events carry no `summary` from 0.96.0
([memory-cloud#1876](https://github.com/kagura-ai/memory-cloud/issues/1876)).
`rememberBatch` counts `skipped` apart from `failed` and reports
`committed_after_timeout` from 0.96.0
([memory-cloud#1873](https://github.com/kagura-ai/memory-cloud/issues/1873)).
`listMatching({ orderBy: "observed_at" })` and the `observed_after` /
`observed_before` filters need 0.127.0
([memory-cloud#2330](https://github.com/kagura-ai/memory-cloud/issues/2330);
`validation_error` before). `listRevisions` may name the `erasure` writer
from 0.123.0
([memory-cloud#2244](https://github.com/kagura-ai/memory-cloud/issues/2244)),
and `rollbackSession` the `not_permitted` skip cause from 0.134.0
([memory-cloud#2432](https://github.com/kagura-ai/memory-cloud/pull/2432)).
`rollbackSession` always sends `dry_run`, `true` by default. A partial
run is a `KaguraPartialSessionRollbackError`, and `session_not_found` a
`KaguraNotFoundError`. Every option is sent only when set, so a call that
uses none of the newer ones works on every server that has the tool.

**Write and read arguments**
([#87](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/87);
[python-sdk#302](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/302)).
Unless noted, a server from 0.82.0 that predates an argument refuses it
(`invalid_argument`) and an older one ignores it. `remember({ observedAt
})`, `updateMemory({ observedAt })` and `remember|update-memory
--observed-at` need 0.127.0
([memory-cloud#2330](https://github.com/kagura-ai/memory-cloud/issues/2330));
recall's `observedAfter` / `observedBefore` go in `filters`, a free-form
object, so before 0.127.0 every server ignores them and filters nothing.
`remember({ dedupe, tagsNormalize, verbose })`, `updateMemory({ verbose
})` and `remember --dedupe/--tags-normalize` need 0.93.0
([memory-cloud#1853](https://github.com/kagura-ai/memory-cloud/issues/1853),
[#1851](https://github.com/kagura-ai/memory-cloud/issues/1851)).
`updateMemory({ addTags, removeTags, detailsPatch })` and `update-memory
--add-tag/--remove-tag/--details-patch` need 0.140.0
([memory-cloud#2585](https://github.com/kagura-ai/memory-cloud/issues/2585)),
and so does the one-call `update-memory --merge-details`, which falls
back to `reference()` and a second write where the server refuses the
patch (0.82.0–0.139.x) or ignores it (before 0.82.0, confirmed with `GET
/api/v1/system/info`). `updateMemory({ expectedVersion })`, `reference({
version })`, `version` on replies, `KaguraVersionConflictError` and
`update-memory --expected-version` need 0.113.0
([memory-cloud#2043](https://github.com/kagura-ai/memory-cloud/issues/2043);
before 0.82.0 it is ignored and guards nothing), as does `session_id` on
write replies
([memory-cloud#2044](https://github.com/kagura-ai/memory-cloud/issues/2044)).
`updateMemory({ acceptSupersedeCandidate })` and `update-memory
--accept-supersede-candidate` need 0.126.0
([memory-cloud#2308](https://github.com/kagura-ai/memory-cloud/issues/2308)).
`reference({ contentOffset, detailsOffset, contextOffset, fields,
maxChars })` and the bounded-reply keys need 0.78.0
([memory-cloud#1685](https://github.com/kagura-ai/memory-cloud/issues/1685)),
which predates the 0.82.0 refusal, so every server that refuses an
undeclared argument declares them. `summary_truncated` /
`summary_original_length` on `remember` come from 0.108.0
([memory-cloud#2003](https://github.com/kagura-ai/memory-cloud/issues/2003)).
`updateSearchConfig({ contentChunksEnabled })` and `context search-config
--[no-]content-chunks` need 0.110.0
([memory-cloud#2015](https://github.com/kagura-ai/memory-cloud/issues/2015);
refused on a LanceDB deployment from 0.112.0, plan-gated from 0.113.0
when `CONTENT_CHUNKS_REQUIRE_PLAN=true`), and `llmSelectorEnabled` /
`--[no-]llm-selector` 0.115.0
([memory-cloud#2144](https://github.com/kagura-ai/memory-cloud/issues/2144)).

**Models, cursors and caps**
([#85](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/85);
[python-sdk#299](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/299)).
The response fields from 0.79.0 to 0.141.0 are typed, each optional with
the Python model's default: `ContextGuardrails.provenance` from 0.79.0
([memory-cloud#1682](https://github.com/kagura-ai/memory-cloud/issues/1682));
the `has_more` / `*_omitted` / `*_truncated` flags of `ListTagsResponse`,
`ListContextsResponse`, `SleepReportDetail`, `SleepAction`, `Agent` and
`GuardrailSet` from 0.82.0; `FailedMemoryInfo.embedding_attempted_at`
from 0.95.0; the `plan_suspended` / `memory_limit_exceeded` skip reasons
from 0.99.0; `WorkspaceMember.seat_paused` from 0.100.0; the
`SearchConfig` `content_chunks_*` fields from 0.110.0–0.113.0, with
`RollbackSummary.chunks_requeued` / `points_requeued` from 0.112.0;
`llm_selector_*` and `ContextGuardrailItem.summary_cut` from 0.115.0;
`MemberAPIKey.default_context_id` / `default_context_name` / `agent_id`
from 0.118.0 and `connector_id` from 0.129.0; `MemoryListItem.observed_at`
from 0.127.0; `IndexerStateMetrics.failed_events` from 0.135.0;
`SleepReport.source` from 0.138.0; and `SleepReportDetail.note` from
0.140.0. `listContexts({ cursor })` and `getState({ cursor })` take the
0.82.0 cursors
([memory-cloud#1743](https://github.com/kagura-ai/memory-cloud/issues/1743)),
and `listAgents` follows them; it sends nothing new, so it works on every
server. So do `getSleepReport({ actionsCursor, actionsLimit, maxChars })`
and `sleep report --actions-cursor/--actions-limit`; a server before
0.82.0 ignores them and sends every action. `getSleepHistory({ source })`
and `sleep history --source` need 0.138.0
([memory-cloud#2219](https://github.com/kagura-ai/memory-cloud/issues/2219)),
where the default lists Sleep runs only; 0.82.0–0.137.x refuse `source`.
The 0.82.0 write caps are checked locally on every server: 50 tags of 100
characters on `remember` / `updateMemory`, 16,384 characters for a
`setState` value. `listEdges` keeps sending `min_weight: 0.0` (the
server's default is 0.05 from 0.117.0,
[memory-cloud#2127](https://github.com/kagura-ai/memory-cloud/issues/2127))
and warns through the client's `warn` option when the server cut a
direction (the 0.82.0 `*_has_more` flags).

**List paging**
([#89](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/89);
[python-sdk#315](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/315)).
`listContexts({ limit })` and `context list --limit` take 1-200 contexts a
page (0.82.0,
[memory-cloud#1743](https://github.com/kagura-ai/memory-cloud/issues/1743));
with `includeDetails` and no non-blank `nameContains` at most 20, refused
before any request, since the server refuses more. `context list
--cursor` pages on, and a cut page prints `has_more` / `next_cursor` on
stderr with the command for the next page, so stdout stays the JSON;
`kagura-memory contexts` names the `context list --cursor` call when more
follow. `getState({ limit, maxChars })` (list mode) takes 1-200 entries
and 10,000-100,000 characters. `nameContains` (0.73.0) is sent trimmed,
and a blank one not at all, and `createContext`'s quota pre-check asks
`list_contexts` for one row. `listContexts` has no `maxChars`: no release
through 0.143.0 declares `max_chars` on `list_contexts`, so 0.82.0 and
later would refuse it. Servers before 0.82.0 ignore these arguments:
`listContexts` returns every context and `getState` every entry.

**MCP URL options and the tool-view reader**
([#83](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/83),
[#91](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/91);
[python-sdk#300](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/300),
[#311](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/311)).
From 0.93.0 a bare `/mcp` lists the `core` profile
([memory-cloud#1849](https://github.com/kagura-ai/memory-cloud/issues/1849);
21 tools on 0.141.0, where `?profile=full` lists 72). A profile is a view,
not an authorization boundary: `tools/call` reaches every tool, so no
`KaguraClient` method is affected. `setup claude|codex|hermes|openclaw
--add-tools` and `kagura-memory-mcp --add-tools` write `?add_tools=`, and
`MemoryClient.getGuardrailDigest({ addTools })` / `guardrails digest
--add-tools` preview that view's instructions (0.129.0,
[memory-cloud#2354](https://github.com/kagura-ai/memory-cloud/issues/2354)).
`setup claude --context` and `kagura-memory-mcp --context` write
`?context=` (0.114.0,
[memory-cloud#2125](https://github.com/kagura-ai/memory-cloud/issues/2125)),
and `kagura-memory-mcp --session-id` (default `$KAGURA_MCP_SESSION_ID`)
sends `Kagura-Session-Id` on every upstream request (0.114.0,
[memory-cloud#2122](https://github.com/kagura-ai/memory-cloud/issues/2122)).
`kagura-memory-mcp` also takes `--tool-profile` (`?profile=`, 0.73.0,
[memory-cloud#1601](https://github.com/kagura-ai/memory-cloud/issues/1601))
and `--guardrails` (`?guardrails=`, 0.74.0,
[memory-cloud#1621](https://github.com/kagura-ai/memory-cloud/issues/1621)).
`doctor`'s last check reports the `tools/list` view of the CLI's MCP URL
(`profile core (default)` on 0.93.0 and later, `no ?profile=` before).
From 0.135.0 `explore` is not in `core`
([memory-cloud#2470](https://github.com/kagura-ai/memory-cloud/issues/2470)),
so `recall`'s `explore_hints` need `?add_tools=explore` or
`?profile=full`. None of these is a tool argument, so `invalid_argument`
never applies: a server older than a query key or header ignores it.
`setup`, `kagura-memory-mcp`, `doctor` and the digest preview read the
URL's query as the server does (the first value wins, even a blank one,
trimmed), `setup claude`'s re-run note names a `?tools=` allowlist the new
entry drops, and `getToolDefinitions()` refuses a malformed `tools/list`
result with `KaguraResponseError`, all client-side.

**Setup context lookup**
([#90](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/90);
[python-sdk#309](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/309)).
`setup claude` resolves a context name (from `--context-id`,
`.kagura.json`'s `context_id` or `KAGURA_CONTEXT_ID`) through
`list_contexts` on the setup key: the first page on any server, then the
exact name with `name_contains` (0.73.0) and the `cursor` (0.82.0) when
the first page says `has_more`, which only 0.82.0 and later send, so both
go only to servers that declare them. Before 0.82.0 the first page is
every context, and no second request is sent. A dashed UUID checks the
first page too: a matching ID or exact name wins, otherwise it is used
as an ID without further pages (#116). No context sends no request, and
neither does `setup codex|hermes|openclaw --dry-run`.
Claude setup validates the resolved ID against ASCII letters, digits,
hyphens and underscores before writing. UUID normalization accepts Unicode
decimal digits as Python does, including non-BMP mathematical digits;
the digit repertoire follows Node's ICU Unicode version, which can differ
from Python's. Harness UUID normalization and dry-run placeholders remain
separate from Claude's resolved-ID validation.

**Auth**
([#81](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/81),
[#92](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/92);
[python-sdk#312](https://github.com/kagura-ai/kagura-memory-python-sdk/pull/312),
[#313](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/313)).
`auth logout` revokes the profile's refresh token, then its access token,
on every server: 0.82.0 and later revoke both with the first request
([memory-cloud#1741](https://github.com/kagura-ai/memory-cloud/issues/1741)),
an older server each as it is sent. Every refresh takes the cross-process
lock and re-reads `credentials.json` first, which matters because a
refresh token is single-use from 0.79.0
([memory-cloud#1686](https://github.com/kagura-ai/memory-cloud/issues/1686));
this is client-side and the same on every server. `auth refresh --help`
cites 0.83.0
([memory-cloud#1738](https://github.com/kagura-ai/memory-cloud/issues/1738)):
a password reset revokes every OAuth token.

**Fixes for every server**
([#79](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/79),
[#80](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/80),
[#102](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/102);
[python-sdk#296](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/296),
[#297](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/297),
[#294](https://github.com/kagura-ai/kagura-memory-python-sdk/pull/294)).
`getSleepReport`, `rollbackSleepRun` and `sleep report|rollback` send
`report_id` alone. SDKs up to 0.14.1 also sent `context_id`, which no
release declares there: 0.82.0 and later refused every call, and older
servers ignored it. From 0.126.0
([memory-cloud#2315](https://github.com/kagura-ai/memory-cloud/pull/2315))
the server authorizes these tools against the report's own context (read
access for a report, the editor or owner role for a rollback), and from
0.140.0
([memory-cloud#2547](https://github.com/kagura-ai/memory-cloud/issues/2547))
`rollbackSleepRun` refuses a Memory Analysis report with
`analysis_report`. `ResourceListItem.context_id` / `context_name` may be
`null` from 0.94.0
([memory-cloud#1863](https://github.com/kagura-ai/memory-cloud/issues/1863)),
for a resource whose contexts were all deleted while it still holds active
tokens. `mintMemberKey` and the CLI's key and invitation readers read the
`akey_…` / `winv_…` ids of 0.89.0 and later
([memory-cloud#1008](https://github.com/kagura-ai/memory-cloud/issues/1008)),
an older server's integer as the integer, and a numeric-string id stays a
string.

**Permission model**
([#85](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/85),
README and docs only). From 0.126.0 an owner or admin reaches every shared
context, and a member or viewer exactly its `allowed_context_ids`; with no
list a viewer reaches every shared context and a member none. A context
outside the list is `KaguraNotFoundError`, and a workspace viewer is
read-only. Resource tokens are workspace-scoped from 0.94.0
([memory-cloud#1863](https://github.com/kagura-ai/memory-cloud/issues/1863)),
and another workspace's token is `KaguraNotFoundError` from 0.97.0
([memory-cloud#1919](https://github.com/kagura-ai/memory-cloud/issues/1919));
`deleteContext` soft-deletes a context's files and `mergeContexts({
deleteSource: true })` moves them from 0.101.0
([memory-cloud#1960](https://github.com/kagura-ai/memory-cloud/issues/1960));
a `supersedes` edge needs both memories to be the caller's from 0.132.0
([memory-cloud#2313](https://github.com/kagura-ai/memory-cloud/issues/2313)).
The README's "Permission model" section has the rest.

**Plan headroom and supersede acceptance**
([#88](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/88);
[python-sdk#314](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/314)).
From 0.142.0 a `bootstrap`, `rememberBatch`, `remember` or `updateMemory`
success may carry `plan_headroom`
([memory-cloud#2615](https://github.com/kagura-ai/memory-cloud/issues/2615)):
one entry per plan dimension (`memories`, `memories_per_day`,
`mcp_calls_per_day`) at 80 % (`warning`) or 95 % (`critical`) of its
effective limit, with `used`, `limit`, `percentage`, `remedies`, `help`,
`plan` when the server knows it and `resets_at` on the daily caps. It is
absent below 80 %. All four type it as `PlanHeadroomNotice[]`, read
fail-open: an entry the SDK cannot read is dropped and the call still
succeeds. The Python SDK's `remember` / `update_memory` return their reply
as an unchecked dict, so for a malformed notice only, Python keeps what
`remember` / `updateMemory` drop here; the CLI's `remember`,
`update-memory` and `files upload --remember` print the reply as sent.
`supersede_candidate.acceptance` (`{ allowed, reason? }`, the
`SupersedeAcceptance` type) says whether the caller may accept the
suggestion: on `reference` from 0.137.0
([memory-cloud#2427](https://github.com/kagura-ai/memory-cloud/issues/2427);
`not_writable`, `not_owner`, `newer_candidate`), with `edge_exists` from
0.138.0
([memory-cloud#2518](https://github.com/kagura-ai/memory-cloud/issues/2518)),
and on every `recall` row that carries a suggestion from 0.142.0
([memory-cloud#2508](https://github.com/kagura-ai/memory-cloud/issues/2508)).
From 0.142.0 a memory carrying `details.tool_trigger` reports the
guardrail gate the accept runs first as `not_writable`
([memory-cloud#2614](https://github.com/kagura-ai/memory-cloud/issues/2614)).
Both keys are response-only, so every server takes these calls; an older
server never sends them.

**Runtime**
([#76](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/76)).
Node.js 20.19.0 or later; this changes nothing on the server side.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.14.1

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to
**0.77.0**, as this release's README states. Per-surface: 0.89.0 the
string public ids (`rtok_…`, `winv_…`, `akey_…`)

**String public ids.** memory-cloud 0.89.0
([memory-cloud#1008](https://github.com/kagura-ai/memory-cloud/issues/1008))
makes resource-token, invitation and member-key ids opaque prefixed
strings and answers an integer path id with HTTP 422.
`ResourceClient.updateToken` / `revokeToken`,
`WorkspaceClient.revokeInvitation` / `revokeMemberKey` and the CLI's
`resource tokens update|revoke`, `workspace invite revoke` and `auth
revoke-key` take the string id; integer ids work as before against older
servers. Two readers still refused a string id (the member-key reader of
`mintMemberKey`, `auth create-key` and `auth list-keys`, and the CLI's
invitation reader), which 0.15.0 fixes
([#102](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/102)).
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.14.0

**Min memory-cloud:** 0.75.0 — checked against memory-cloud up to
**0.77.0**, the first release that records it (parity target: the Python
SDK and CLI 0.42.0). Per-surface: 0.77.0 `setup codex|hermes|openclaw
--url-form --oauth`

**Harness OAuth URL form**
([python-sdk#282](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/282)).
`setup codex|hermes|openclaw --url-form --oauth --mcp-url URL` writes an
entry with no key, which the harness signs in to itself; it needs the
OAuth client registration memory-cloud 0.77.0 opens to those harnesses
([memory-cloud#1657](https://github.com/kagura-ai/memory-cloud/issues/1657)).
Setup first sends one unauthenticated `GET /api/v1/system/info` and stops
(exit 1), having run and written nothing, on an older server or a version
it cannot confirm; `--dry-run` sends no request. **`update-memory
--details/--location/--merge-details`**
([python-sdk#247](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/247))
work on any server. From 0.78.0
([memory-cloud#1685](https://github.com/kagura-ai/memory-cloud/issues/1685))
a `reference` reply can leave a large `details` out, and `--merge-details`
then stops without writing. **Model checks**
([python-sdk#277](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/277)):
`getServerInfo`, `checkServerVersion`, `getEmbeddingStatus`,
`getMemoryStats`, `findDuplicates` and `listEmbeddingModels` check the
body against the Python model; client-side, any server.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.13.0

**Min memory-cloud:** 0.75.0. Per-surface: 0.77.0
`ServerInfo.terms_version`

`ServerInfo.terms_version` (memory-cloud 0.77.0,
[memory-cloud#1665](https://github.com/kagura-ai/memory-cloud/issues/1665))
is the deployment's terms-of-service version, `null` when it does not
record acceptance and on an older server. The resource and files commands
print the Python CLI's model dumps
([#66](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/66)),
client-side. `MIN_SERVER_VERSION` stays **0.75.0**.

## 0.12.0

**Min memory-cloud:** 0.75.0. Per-surface: 0.42.0 the `workspace` group
and `auth create-key|list-keys|revoke-key`; 0.54.0 `recordMeasurement` /
`recallSeries` (`measure record|series`) and the `listMemories` bounding
box; 0.74.0 `guardrails load|digest`, `MemoryClient` and `setup
codex|hermes|openclaw --agents-md`; 0.77.0 the REST tags route's
`context_name` for a `listTags` drill-down

The CLI reaches every Python CLI command but `ingest`
([#57](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/57)).
The `workspace` group and the `auth` key commands take only the workspace
owner's static API key. Before 0.77.0 a `listTags` drill-down names the
context with one MCP `list_tags` call. `checkServerVersion()` and
`doctor` read server versions as the Python SDK reads them.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.11.0

**Min memory-cloud:** 0.75.0. Per-surface: 0.65.0 `update-memory
--dismiss-supersede-candidate`; 0.69.0 `recall --rerank/--no-rerank`;
0.73.0 `context list --name-contains/--summary/--details`

`--stats` works on any server. Without `--rerank` or `--no-rerank`, a
0.69.0 server follows the context's search config. An older server drops
`--dismiss-supersede-candidate` silently, and one older than 0.73.0
ignores `--name-contains` and lists every context.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.10.1

**Min memory-cloud:** 0.75.0. Per-surface: 0.17.2 `listTags({ withTags })`
(now the REST tags route)

A `listTags` drill-down went to the MCP `list_tags` tool, which has no
`with_tags` through 0.76.0 and drops arguments it does not know, so every
drill-down returned the whole vocabulary. It now calls the REST tags
route, which has had the filter since 0.17.2.
`createContext`'s `resourceId` and `setupResource`'s `summary` are no
longer sent: no server through 0.76.0 reads them.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.10.0

**Min memory-cloud:** 0.75.0. Per-surface: 0.24.0 `recall
--trusted-only`; 0.70.0 `auth login --invite` (`features.beta_invites`),
0.76.0 its one-link hand-off and the device sign-in 429; 0.73.0 `setup
claude|codex --tool-profile`; 0.74.0 `setup claude|codex --guardrails`

A server older than 0.70.0 takes no invites; before 0.76.0
([memory-cloud#1655](https://github.com/kagura-ai/memory-cloud/issues/1655))
`auth login --invite` shows two steps instead of one link. From 0.76.0
([memory-cloud#1656](https://github.com/kagura-ai/memory-cloud/issues/1656))
device sign-in is rate-limited per address, and the 429 says how long to
wait. A server ignores a `?profile=` or `?guardrails=` it predates.
`MIN_SERVER_VERSION` stays **0.75.0**.

## 0.9.0

**Min memory-cloud:** 0.75.0, raised from 0.17.1
([#43](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/43)).
Per-surface: 0.65.0 `updateMemory({ dismissSupersedeCandidate })`; 0.73.0
`listContexts({ nameContains, includeSummary, includeDetails })` and
`recallUpcoming({ includeDetails })`; 0.74.0 `loadGuardrails`; 0.75.0
the `gate`-typed plan and quota errors and the `list_contexts` `hint`

`MIN_SERVER_VERSION` moved to 0.75.0 because the typed surface had
outgrown 0.17.1: the gate-based error classes read a field only 0.75.0
sends, and `recallNearby` (0.5.0) needs 0.53.0. It stays advisory. Fields
the server was already sending are typed, with their own floors:
`SleepRunStatus` `"degraded"` 0.43.0, `merge_retention_result` 0.45.0,
`Edge.origin` 0.52.0, `MemoryListItem.location` 0.54.0,
`erasure_pseudonymized` 0.55.0, `memories_per_day_exceeded` 0.68.0 and
`ServerInfo.search_defaults` 0.69.0. memory-cloud 0.73.0 slimmed the
default `list_contexts` and `recall_upcoming` rows; the new options ask
for the fields again.

## 0.8.1

**Min memory-cloud:** 0.17.1. Per-surface: 0.34.0 the `getMemoryStats`
sort fields; 0.69.0 `recall({ useRerank: false })`

From 0.69.0 `use_rerank` has three states (omitted follows the context's
search config), so `false` is now sent; before 0.69.0 nothing changes.
`getMemoryStats` sorts by `access_count` by default, since 0.34.0 dropped
`use_count`.

## 0.1.0 – 0.8.0

**Min memory-cloud:** 0.17.1. Per-surface: 0.49.0 the agent control plane
(0.2.0)

The record runs out here: the changelog of these releases names no other
server floor. The agent registry, the context bindings,
`getAgentBootstrap` and `AgentsClient` (0.2.0) need 0.49.0; 0.9.0's entry
gives `recallNearby` (0.5.0) 0.53.0.
