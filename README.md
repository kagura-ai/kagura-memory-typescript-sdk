<p align="center">
  <strong>Kagura Memory SDK for TypeScript</strong> — Node.js client for <a href="https://github.com/kagura-ai/memory-cloud">Kagura Memory Cloud</a>
</p>

## What is this?

This SDK connects your TypeScript/JavaScript code to [Kagura Memory Cloud](https://github.com/kagura-ai/memory-cloud), giving AI agents the ability to **remember, search, and learn** from past interactions. It is a TypeScript port of the [Python SDK](https://github.com/kagura-ai/kagura-memory-python-sdk) core:

| Client | Protocol | Use Case |
|--------|----------|----------|
| **`KaguraClient`** | MCP (JSON-RPC) | Direct memory ops — remember, recall, explore, reference, forget |
| **`ResourceClient`** | REST API | External data ingestion — push data from Slack, CI/CD, CRM into Kagura |
| **`FilesClient`** | REST + presigned PUT | File uploads with sha256 integrity binding |
| **`WorkspaceClient`** | REST API | Workspace member, invitation, and API key management; operation history (web session) |
| **`SecretClient`** | REST API | [Zero-knowledge secrets](#zero-knowledge-secrets) — age-encrypted on your machine, opaque to the server |
| **`AgentsClient`** | REST API | Agent bootstrap for API-key-only callers (no MCP session) |
| **`MemoryClient`** | REST API | [Tool guardrails](#tool-guardrails-over-rest-memory-cloud-v0740) for API-key-only callers — the `AGENTS.md` export digest and the guardrail set |

A `kagura-memory` command-line tool ships alongside it, mirroring the Python
CLI's `kagura` command — see [Command line](#command-line).

For Claude Desktop, the [MCPB extension](docs/mcpb.md) provides browser sign-in
and a refresh-aware connection without Python or a global CLI install. The npm
package also includes `kagura-memory-mcp`, a transparent stdio/HTTP proxy.

## Installation

```bash
npm install kagura-memory
```

Requires Node.js >= 22.12.0 (this runtime migration drops Node 20). Zero
runtime dependencies — the one optional peer dependency, for
[zero-knowledge secrets](#the-crypto-package-is-opt-in), is never installed
unless you ask for it.

Targets memory-cloud **v0.75.0** (`MIN_SERVER_VERSION`) and is checked
against memory-cloud up to **v0.231.0**; the Python SDK 0.44.0, its
parity target, is checked up to v0.142.0 (v0.143.0 changes nothing a
client sees), and its own `MIN_SERVER_VERSION` stays at an advisory
0.17.1. `checkServerVersion()` warns, and never throws, on an older
server, which still answers: it reports a tool it predates as not found
and leaves out fields it predates, and an option it predates is ignored
before v0.82.0 and refused (`invalid_argument`) from v0.82.0. A
pre-release of the minimum (`0.75.0-rc1`) counts as older, and a version
it cannot read (`0.75`, `main-abc123`) gets no warning, as in the Python
SDK. The method notes below say which server version a feature needs, and
[`docs/compatibility.md`](docs/compatibility.md) lists every floor by
release.

## Quick Start

```ts
import { KaguraClient } from "kagura-memory";

// Credentials resolve automatically: explicit apiKey > KAGURA_API_KEY env
// > OAuth profile (~/.kagura/credentials.json, shared with the Python CLI)
// > .kagura.json
const client = new KaguraClient();

// Store a memory
const stored = await client.remember({
  contextId: "your-context-id",
  summary: "User prefers TypeScript strict mode",
  content: "Enabled strict + noUncheckedIndexedAccess in all new projects.",
  type: "note",
  tags: ["typescript", "preferences"],
});

// Search memories (hybrid semantic + keyword)
const hits = await client.recall({
  contextId: "your-context-id",
  query: "typescript preferences",
  k: 5,
});

for (const memory of hits.results as Array<Record<string, unknown>>) {
  console.log(memory.summary);
}

await client.close();
```

### Authentication

Four ways to authenticate, in resolution order:

1. **Explicit key** — `new KaguraClient({ apiKey: "kagura_..." })`
2. **Environment** — `KAGURA_API_KEY` (+ optional `KAGURA_MCP_URL`)
3. **OAuth profile** — `~/.kagura/credentials.json`, written by `login()`
   (below) or the Python CLI's `kagura auth login`. Profiles
   (`KAGURA_PROFILE` env or `{ profile: "name" }`) and auto-refresh work
   exactly like the Python SDK; the credentials file is shared between both
   SDKs. Every refresh (a client's, `kagura-memory-mcp`'s, `refresh()`'s,
   `auth refresh`'s and `auth token`'s) takes one lock on the file and
   re-reads it first, so processes sharing a profile refresh it once, and a
   `credentials.json` that exists but cannot be read is never rewritten (see
   [Refreshing](#refreshing)).
4. **Config file** — `.kagura.json` in the working directory or home:

```json
{
  "api_key": "kagura_your_api_key",
  "mcp_url": "https://memory.kagura-ai.com/mcp"
}
```

Each credential is sent only to a URL from its own source, or to one you
pass for the call (`mcpUrl`, `--mcp-url`, `--server`):

| Credential | MCP URL, when none is passed |
| --- | --- |
| explicit `apiKey`, or a typed `--api-key` | the default, `https://memory.kagura-ai.com/mcp` |
| `KAGURA_API_KEY` | `KAGURA_MCP_URL`, else the default |
| OAuth profile | the URL the profile was logged in to |
| `.kagura.json` `api_key` | that same file's `mcp_url`, else the default |

A `.kagura.json` is looked for in the current directory first, so a
directory you did not write (a cloned repository) can hold one. Its
`mcp_url` therefore goes only with the `api_key` in that same file, never
with `KAGURA_API_KEY` or a profile's token; a blank `api_key` there is no
key and leaves its `mcp_url` unused too, and a blank `mcp_url` is none.
`KAGURA_MCP_URL` goes with `KAGURA_API_KEY` only. Which credential wins
is unchanged. When the CLI passes over a file's `mcp_url` that differs from
the URL it used, it says so in one line on stderr (never the key): to use
that server, set `KAGURA_MCP_URL` for `KAGURA_API_KEY`, log a profile in
there (`kagura-memory auth login --server <url>`), or put that server's
`api_key` in the same file. The file's URL is shown once in the
description and never inside a suggested command or after a flag or
variable: the remedy says "that server's URL" instead. A URL with a
character a shell reads as syntax (`` ` `` `$ ; & | < > ' " \ ( ) { } [ ] * !`),
a user or password, a control, bidirectional-format or whitespace
character, or another scheme is shown as `(a value that is not a plain
http(s) URL)`.

A value you type or pipe in for one command rides on the account
credential's request: the resource key of `resource ingest`,
`ingest-batch` and `import` (`-k`), the value of `secret put` and
`secret rotate`, and the secret `secret grant` decrypts and re-encrypts to
the recipients the server lists. These commands take `--mcp-url` for the
server to send it to. Without it, when the account credential is the
`api_key` of a `.kagura.json` in the current directory (not your home
directory) and that file's `mcp_url` would be the server, they stop with
exit 1 before sending anything, name the file and its URL, and say to pass
`--mcp-url` with that server's URL. A home-directory file,
`KAGURA_API_KEY`, an OAuth profile and the default URL are unchanged.
When such a command goes ahead under the `api_key` of a current-directory
`.kagura.json` (to the default server, or to `--mcp-url`), it prints one
line on stderr before anything is sent, naming the file and never the key:
`Note: this command runs under the api_key in ./.kagura.json (current
directory); the value you give goes to that account. To use another
account, run it from a directory without a .kagura.json api_key.` stdout
is unchanged. For these commands `KAGURA_API_KEY` and an OAuth profile
rank above a `.kagura.json` `api_key`, so either also takes its place.

Credentials travel over HTTPS only. Every client, `login()`, `auth login
--server` and the URL every `setup` subcommand puts in a harness entry
(`setup claude`, `setup codex`, `setup hermes` and `setup openclaw`)
refuse a plain-HTTP URL unless its host is `localhost`, `127.0.0.1` or
`[::1]`; `doctor` warns about a resolved MCP URL like that and skips the
server check, as the Python CLI does, and fails a configured `mcp_url`
like that which the credential does not use (see `doctor`). The URL is
read as `fetch` reads it, so the scheme in any case (`HTTP://`), without
its slashes (`http:host`), or with whitespace or control characters
around it or a tab or newline inside it is refused all the same, as in
the Python SDK.

### Command line

`kagura-memory` mirrors the Python CLI's `kagura` command: its subcommands
and flags take the Python CLI's names, and it prints the same JSON on
stdout and exits with the same codes (2 for a usage error, 1 for a runtime
failure). An option a command, a group or the root does not take is
refused in the words of click 8.3, the version the Python CLI's lockfile
pins: `Error: No such option: --x`, naming the option without any value
given in it, and for a long option close to one the command takes,
click's suggestion after it (`Did you mean --json?`, or `(Possible
options: --end, --period)` for more than one); click 8.4 and later write
`No such option '--x'.`. An option given no value is `Error: Option '-w'
requires an argument.`. Either error wins over `--help`, as click reads
the whole command line first, and only the first one is reported,
followed by the command's help (where click prints its usage line and a
`Try '… --help'` hint first). An unknown option does not win over
`--help` where the Python CLI passes such options on
(`ignore_unknown_options`: `secret exec`, and `measure record` for a
negative VALUE), so `secret exec --help --bogus` prints the help; without
`--help`, `secret exec` still refuses an unknown option before the child
command rather than running it as that command. The one command not
ported, the few options only this bin has, and the deliberate
differences are listed below. The parity target is the Python CLI
**0.44.0**.

Values are read as click reads them. A choice matches exactly, as click's
`Choice` does, except where the Python CLI declares one case-insensitive
(`--source-type`, `--progress`), casefolded as click folds it; a number
is read as Python's `int()` and `float()` read it, `1_000`, any decimal
digit (`١٢`, `１２`) and the whitespace they skip included (a BOM is no
whitespace to them); an id argument (`TOKEN_ID`, `INVITATION_ID`,
`KEY_ID`) is sent exactly, an integer however large, or a string id
(`rtok_…`, `winv_…`, `akey_…`, memory-cloud v0.89.0+) as typed; and an
out-of-range value is echoed as click converted it (`files upload
--importance 2` is refused as `2.0 is not in the range 0.0<=x<=1.0.`).
A failure prints `Error: <message>` on stderr, and a quota or plan
refusal adds the lines the Python CLI adds: `  Resets at: <time>`, in
Python's `isoformat()` form, and `  Required plan: <label> (<key>)`.

```bash
npx kagura-memory --help
```

| Group | Commands |
|---|---|
| `auth` | `login` `logout` `refresh` `status` `use` `list` `token` `create-key` `list-keys` `revoke-key` |
| `context` | `list` `create` `update` `delete` `search-config` (plus the `contexts` alias) |
| memory | `remember` `recall` `reference` `forget` `update-memory` `explore` `bootstrap` `changes` `list` |
| `edge` | `list` `create` `update` `delete` |
| `sleep` | `history` `report` `rollback` |
| `measure` | `record` `series` |
| `files` | `upload` `list` `delete` `download-url` |
| `guardrails` | `load` `digest` |
| `resource` | `tokens {list,create,update,revoke}` `list` `setup` `schema` `stats` `indexer-status` `events` `ingest` `ingest-batch` `import` |
| `secret` | `keygen` `list` `put` `get` `grant` `revoke` `rotate` `delete` `pubkeys` `approve` `audit-verify` `exec` |
| `setup` | `claude` `codex` `hermes` `openclaw` |
| `workspace` | `list` `member {list,add,set-role,remove}` `invite {create,list,revoke}` |
| other | `config show` `doctor` |

```bash
npx kagura-memory auth login --profile work --read-only
npx kagura-memory recall "OAuth setup" -c dev -k 10
npx kagura-memory recall "dependency injection" --no-rerank   # skip reranking; no flag follows the context config (v0.69.0+)
npx kagura-memory recall "project context" --verbosity full   # uncut summaries + tags; compact is the server default (v0.108.0+)
npx kagura-memory recall "deploy runbook" --full 1 --max-chars 40000   # content on the top hit only (v0.114.0+); reply budget (v0.82.0+)
npx kagura-memory recall "which day the team meets" --order date   # oldest first, each hit dated (v0.182.0+)
npx kagura-memory recall "ABC-1234 waterproof" --semantic-weight 0.4 --bm25-weight 0.6   # hybrid weights for this call only (v0.200.0+)
npx kagura-memory recall "deploy runbook" --verbosity minimal --max-chars 2000   # smallest reply; recall's budget starts at 2000 (v0.202.0+)
# A server that refuses one of --verbosity/--full/--max-chars (invalid_argument) gets one
# retry without the ones it names (every one it sent when it names none), with a note on stderr.
npx kagura-memory remember -s "FastAPI DI" --content "Use Depends()" --tags "python,fastapi"
npx kagura-memory remember -s "Release 2.0 shipped" --content "..." --observed-at 2026-11-01   # when the fact held (v0.127.0+)
npx kagura-memory remember -s "Deploy key rotated" --content "..." --dedupe check   # a duplicate_candidate prints with exit 0 (v0.93.0+)
npx kagura-memory update-memory -m MEM_UUID --add-tag status:done --remove-tag status:open \
  --details-patch '{"status": "done"}' --expected-version 3   # partial edits (v0.140.0+), guarded (v0.113.0+)
npx kagura-memory update-memory -m MEM_UUID --accept-supersede-candidate   # shadow the suggested older memory (v0.126.0+)
npx kagura-memory context search-config CTX_UUID --content-chunks   # owner only (v0.110.0+)
npx kagura-memory context search-config CTX_UUID --fusion rrf   # hybrid fusion: auto, rrf or weighted (v0.178.0+)
npx kagura-memory context search-config CTX_UUID --user-facts-lane   # recall also returns user_facts (v0.184.0+)
npx kagura-memory workspace list   # your workspaces; then context list --workspace-id WS_UUID (v0.177.0+)
npx kagura-memory bootstrap --since 7d --format index --max-chars 5000   # open a session (v0.93.0+; index/--max-chars < 10000 v0.115.0+)
npx kagura-memory bootstrap --notices off   # a cron job or CI step: no service notices used up (v0.161.0+)
npx kagura-memory changes 7d --until 1d   # days back instead of ISO 8601 (v0.212.0+)
npx kagura-memory changes 2026-11-04T09:00:00Z --by-me   # what you wrote since then (v0.93.0+; --by-me v0.114.0+)
npx kagura-memory list --filters '{"type": "task", "details.status": "open"}' --order-by created_at   # exact filters, a total, no ranking
npx kagura-memory list --filters '{"event_after": "2026-10-01", "event_before": "2026-11-01"}' --order-by event_start   # by the event's own date (v0.152.0+)
npx kagura-memory list --source-ref unknown   # by the client that created a memory (v0.225.0+)
npx kagura-memory forget --ids "$ID1,$ID2"   # one row per id: deleted / skipped / error (v0.117.0+)
npx kagura-memory restore MEM_UUID   # bring back a memory forget deleted, wherever it lives (v0.208.0+)
npx kagura-memory measure record <context-id> weight_kg 71.5 --unit kg
npx kagura-memory measure metrics <context-id>   # what has been recorded (v0.225.0+)
npx kagura-memory measure list <context-id> --metric weight_kg --unit kg   # single observations, newest first (v0.225.0+)
npx kagura-memory setup codex --dry-run   # show the command and the entry; change nothing
npx kagura-memory setup claude --add-tools explore --context <context-id>   # ?add_tools= (v0.129.0+), ?context= (v0.114.0+)
npx kagura-memory guardrails digest <context-id> --target instructions --add-tools explore  # …for ?add_tools=explore
npx kagura-memory doctor   # ends with the tools/list view of the CLI's MCP URL
```

The context id comes from `-c/--context-id`, or from `context_id` in
`.kagura.json`. Credentials live in `~/.kagura/credentials.json` and are
shared with the Python CLI, so either tool can create a profile the other
then uses.

**`bootstrap`, `changes`, `list` and `forget --ids`** (memory-cloud
v0.93.0+; `forget --ids` v0.117.0+) are the Python CLI 0.44.0's session
commands. Each prints the Python SDK model's dump of the reply: a field
the server left out prints with its default, a timestamp in pydantic's
form. `list` is the MCP `list` tool (`listMatching`) and takes
`--filters` as a JSON object; it is no longer a spelling of `auth list`,
the one bare `auth` alias that gave way. `forget --ids` takes 1-50
comma-separated memory UUIDs and refuses `-k` (exit 1, as Python); when
every id failed it prints one `<id> <status> [<error>]` row per id on
stderr before the error, so the `not_attempted` ones can be resent.

**`context list`** prints the `list_contexts` reply as JSON on stdout.
From memory-cloud v0.82.0 that is one page: 100 contexts by default, or
`--limit N` (1-200), and a page also stops at 20,000 characters. When a
page was cut, a line on stderr says so, as the Python CLI's does:
`has_more: true; next_cursor: "100". For the next page, run the command
again with the same options and --cursor "100".` The cursor is printed
there only when it is ASCII digits, the only form the server takes back;
any other `next_cursor` is left to the JSON (`--cursor set to next_cursor
from the JSON`), so nothing a shell would expand or a terminal would
interpret reaches stderr. A blank `--cursor` is unset, so a script can feed
back `jq -r '.next_cursor // empty'`. `--details` with a `--limit` above 20
and no non-blank `--name-contains` is a usage error (exit 2) before any
request, since the server refuses that page. Servers before v0.82.0 return
every context and ignore `--limit` and `--cursor`. **`contexts`**, the
short form, takes no options and prints one page, the 100 most recently
used contexts; when more follow, its stderr line names the
`kagura-memory context list --cursor "100"` call for the next page.

```bash
npx kagura-memory context list --limit 50
npx kagura-memory context list --limit 50 --cursor 50   # the next_cursor of the page before
npx kagura-memory context list --workspace-id WS_UUID   # another workspace of yours (v0.177.0+)
```

**`context list --workspace-id`** (memory-cloud v0.177.0+) lists another
workspace the account is a member of, an id from **`workspace list`**,
which calls the MCP tool `list_workspaces` with the usual credential (no
owner key; a connector key is refused) and prints one row per workspace: `ID`, `NAME`, `ROLE`,
`CURRENT` (the connection's workspace) and `USABLE` (`yes`, or `no` with
the reason: `workspace_suspended`, `feature_not_available`), or with
`--json` the Python SDK model's dump, as the Python CLI 0.49.0 prints both;
the NAME column is as wide as the longest name (at least the header),
counting an East Asian wide or fullwidth character (CJK, most emoji) as two
columns, so no name is cut. `--workspace-id` must be a UUID (exit 2).
**`context search-config --fusion auto|rrf|weighted`** (v0.178.0+) sets
how hybrid recall fuses its two legs; any other value is a usage error
(exit 2). **`--user-facts-lane` / `--no-user-facts-lane`** (v0.184.0+) turn
the context's user facts lane on or off; giving both is a usage error, and
without either the setting is not sent. While the deployment marks memories
about the user (v0.189.0+), they need the context owner or a workspace
owner/admin. **`--user-fact-mark auto|off`** (v0.193.0+, context owner or
workspace owner/admin) sets the context's user-fact mark; any other value is
a usage error (exit 2), and without it the setting is not sent. The Python
CLI 0.44.0's **`--llm-selector` /
`--no-llm-selector`** are gone (memory-cloud v0.192.0 removed the recall LLM
selector): they are unknown options here (exit 2), and nothing about the
selector is sent. `kagura-memory recall` prints the
reply's `user_facts`, when the server sends it, after `results`, and with it
whatever else the server sends (`origin`, `user_facts_truncated`,
`topic_bundles`).

**`update-memory --merge-details`** (and `--details-patch`, a patch you
write yourself) sends `--details` / `--location` as one `details_patch`
call, as the Python CLI 0.44.0 does: the server merges their top-level keys
over the stored details, keeps the rest, and deletes a key given as `null`.
Before memory-cloud 0.140.0 there is no `details_patch`, so the command
falls back to reading the memory with `reference()` and writing the merged
object — two calls, not one atomic update — and says so on stderr:

| Server | First call | Then | Exit |
|---|---|---|---|
| 0.140.0+ | `update_memory` with `details_patch` and every other flag | nothing | 0 |
| 0.82.0–0.139.x | refused: `invalid_argument` listing exactly `details_patch` in `unknown_arguments`, nothing written | `reference()`, then the merged object as `details` with every other flag (`--expected-version` still guards it on 0.113.0+) | 0 |
| 0.82.0+, refused for any other reason (or naming another argument too) | the error | nothing | 1 |
| before 0.82.0 | ignored: success without `version`, the other flags applied (or ignored) | `GET /api/v1/system/info`; below 0.82.0, `reference()` and the merged details alone | 0, or 1 naming each of `--add-tag` / `--remove-tag` / `--expected-version` / `--accept-supersede-candidate` / `--observed-at` it sent, after printing the reply |
| a reply without `version` from 0.82.0+, an unparseable version or a failed probe | — | nothing more written | 1 |

The fallback merge follows the server's rule (`null` deletes) and folds
`--observed-at` into the merged details. A bounded `reference()` reply
(`details_omitted`, a `details_json` page) is refused, never merged.
`--details-patch` cannot be combined with `--details` / `--location` /
`--merge-details`, `--tags` replaces the whole list where `--add-tag` /
`--remove-tag` edit it, and a refused `--expected-version` prints the
server's message with `  Current version: N` (and `  Help:`).

**`resource setup`** names the new context after the resource, or `-n/--name`
(lowercase letters, digits, `-` and `_`, at most 100), which a workspace
that already has a context of that name needs. It prints Python's six
fields, `context_id`, `context_name`, `resource_id`, `token`, `token_id`
and `warning` (null when the server sends none); the token is shown this
once. `--summary` is accepted and ignored, with a note on stderr, since
the server's `setup_resource` has no summary: the context's owner sets it
afterwards with `kagura-memory context update <context_id> --summary …`.
As in Python, `resource tokens revoke` prints `Token revoked.`, and
`resource schema` prints `No schema registered for this resource.` when
there is none (the route's 404).

**`resource list`** (`ResourceClient.listResources()`) also lists a resource
whose contexts were all deleted while it still holds active tokens, with
`context_id` and `context_name` null (memory-cloud v0.94.0+), so those
tokens stay reachable; revoking its last token removes the row.

**Records print as the Python CLI prints them.** `resource tokens
list|create|update`, `resource list|stats|indexer-status|events|schema`,
`resource ingest|ingest-batch|setup`, `files list` and `files upload`
print the result as the Python CLI does, `model_dump_json(indent=2)` of
the Python SDK's model
([#66](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/66)):
the model's keys in its order, its default for a key the server left out
(`null`, `false`, `0`, `[]`, `{}`, `"success"`), and no key it does not
have. Each value is what the model's type makes of it: `"12"` for an int
prints `12`, a float prints as one (`1.0`, `1e-6`), a resource event's id
past 2^53 prints exactly, and a timestamp prints in pydantic's form
(`2026-06-01T09:00:00.5+00:00` as `2026-06-01T09:00:00.500000Z`), which
is the form memory-cloud already sends. A record the model refuses (a
required field missing, a value of the wrong type) exits 1 with the
Python SDK's `KaguraResponseError` text, e.g. `ResourceClient.list_tokens:
unexpected server response for PaginatedResourceTokensResponse
(tokens.0.created_at: Field required). …`, and so does a body that is no
record at all (`null`). An untyped mapping nested past pydantic's limit
(256 containers) exits 1 with pydantic's `Error serializing to JSON:
ValueError: Circular reference detected (depth exceeded)`. The body is
read as Python's `json.loads` reads it
([#69](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/69)),
so an int field sent `9007199254740993` prints exactly, one sent `1e20`
exits 1 as pydantic refuses it (`Unable to parse input string as an
integer, exceeded maximum size`), and a float field sent `-0` prints
`0.0`. Inside an untyped mapping (an event's `payload`, a batch's
`errors`) the keys print in the server's order (`{"b": 1, "2": 2}` stays
so) and each number as Python read it (`1.0`, `1e+16`, `-0.0`, an
integer past 2^53 exactly). `NaN` and `Infinity` are read, and print
`null` as pydantic writes them; an integer of more than 4,300 digits
makes the body non-JSON, as Python's `int()` limit does; and a body
nested deeper than 973 containers exits 1 with Python's `maximum
recursion depth exceeded while decoding a JSON array from a unicode
string`. A string value holding a lone surrogate (`"\ud800"`) exits 1
with pydantic's `Error serializing to JSON: UnicodeEncodeError: 'utf-8'
codec can't encode character '\ud800' in position 0: surrogates not
allowed`; a key of the untyped mapping itself holding one prints as
three U+FFFD, as pydantic converts it, and a key of a mapping nested
inside it exits 1 like a value. Three differences remain. Python's depth
is its recursion limit less the stack in use: 973 is what these commands
reach, and `doctor` given such a `/api/v1/system/info` body reports a
failed server check where Python stops with a traceback. The body is
decoded as UTF-8, as `fetch` decodes every body: one that is not valid
UTF-8 is read with U+FFFD in place of the bad bytes, where Python calls
it non-JSON, or, for a lone surrogate sent as its three raw bytes
(`ED A0 80`), reads it and then refuses the dump; and a UTF-16 or UTF-32
body, with or without a BOM, which Python's `json.loads` detects and
reads, is non-JSON here (`Server returned a non-JSON body (HTTP 200)
…`). No memory-cloud server sends either. And only REST bodies are read
this way: the MCP commands (`recall`, `remember`, …) still print a whole
float as `1` and list an object's integer keys first.

**Files and imports.** The `files` commands take their workspace from the
credential's own source, as the Python CLI does (its #115): `-c` when
given, else the OAuth profile's workspace, else the `context_id` of the
`.kagura.json` that holds the key; a `KAGURA_API_KEY` key needs `-c`.
`files delete` prints `Deleted <file_id>` and `files download-url` the bare
URL. `files upload --remember` writes the memory the Python CLI writes
(`source_uri` the file's `file://` URI, `details` the file's id, sha256,
size and type), and prints `{"file": …, "memory": …}`, the file as its
model reads it. `resource import` detects the format by the file's
extension, so stdin needs `--format`, and reads CSV and JSON the way
Python's `csv` and `json` modules read them, with their error messages
(exit 1). A row keeps its keys in the order read, and a doc_id taken from
a number is Python's `str()` of it as written (`1234567890123456789`,
`10.0`, `1e+20`). A `NaN` or `Infinity` in the input fails the batch
holding it, as the Python CLI's request encoding does (`Out of range float
values are not JSON compliant: nan`), rather than being sent as `null`. A
doc_id outside 1-255 characters and a CSV row with more cells than the
header are refused before anything is sent, where the Python CLI stops
with a traceback. Two limits of JavaScript numbers remain: a number in the
payload is sent as JavaScript reads it, so an integer past 2^53 loses its
last digits and `10.0` is sent as `10`, where Python sends them as
written; and `-V` above 2^53 is refused as too large (exit 2), where
Python sends it. The summary prints as Python's `json.dumps` prints it
([#69](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/69)):
`created` and `failed` add up exactly past 2^53, and each error keeps
the server's key order and numbers (`1.0`, `1e+16`, `NaN`); a lone
surrogate in an error's string or key prints as `?` (one per code unit,
`"😀???x"`), as the Python CLI's UTF-8 stdout with `errors="replace"`
writes what `json.dumps` kept. The counts in
`--progress json`'s events (`detail.created_so_far`, the success event's
`detail.created`) are still JavaScript numbers, so past 2^53 they are
rounded where Python's are exact; `-v` prints no counts.

**Progress.** `files upload` and `resource import` take `-v/--verbose`
(repeatable) and `--progress rich|json|none`. Progress goes to stderr, one
line per event, so stdout carries the same result either way.
`--progress json` writes the Python CLI's NDJSON,
`{"v": 1, "ts": …, "stage": …, "kind": …, "msg": …, "detail": …}`, whose
last event is the operation's single `success` or `error`; `-v`, or
`--progress rich`, writes the lines the Python CLI shows
(`→ Reserving upload report.pdf (1234 bytes)`, `✓ Upload complete`,
`✗ Upload failed: …`); `--progress none` is silent even with `-v`.
As in the Python CLI (0.41.1+), `files upload --remember` reports success
only once the linked memory is written (a failed write ends the stream
with that error), and `resource import` starts its stream only once its
client is built, so a credential that fails prints the error alone. A
stderr closed early (`2>&1 | head -1`) does not stop the upload or the
import. Ctrl-C ends the process without a final event (Node's default
SIGINT handling exits at once), where the Python CLI catches the
interrupt and ends the stream with `error`.

**Connecting a harness.** Each `setup` subcommand sets up an MCP entry
named `kagura-memory`: the URL plus a Bearer header, or, with
`--url-form --oauth` (below), the URL alone, which the harness signs in
to itself. The key is never printed, and no harness CLI gets it on its
command line.

`setup claude` also writes `.kagura.json` (0600, gitignored). Its key
comes from `--api-key`, else the `api_key` in the project's own
`.kagura.json` (the one in `--project-dir`; a blank one counts as none),
else `KAGURA_API_KEY`. The URL comes from `--mcp-url`, else from the
key's own source: that file's `mcp_url` for that file's `api_key`,
`KAGURA_MCP_URL` for `KAGURA_API_KEY`, else the default; an empty
`--mcp-url` counts as none, as Python's `or` reads it. The file's
`mcp_url` is never paired with `--api-key` or `KAGURA_API_KEY`, and
`KAGURA_MCP_URL` never with `--api-key` or the file's `api_key`; when
either is passed over, stderr says so. With `--scope user` the entry
sends `$KAGURA_MCP_API_KEY`, not the file's `api_key`, so the file's
`mcp_url` is not its URL either: setup stops with nothing written unless
`--mcp-url` (or `KAGURA_MCP_URL`) names that server. It never takes them from `~/.kagura.json`, nor, with
`--project-dir`, from the current directory's `.kagura.json`: those are
another project's credentials. `.kagura.json` gets the URL as given; the
parameters that `--guardrails`, `--tool-profile`, `--add-tools`,
`--context` and `--notices` set go on the entry's URL only. A plain-HTTP URL to a host other than localhost is refused,
whichever of the three it came from, before anything is written or run
(exit 1, `Connection failed: MCP URL must use HTTPS for security …`, the
Python CLI's words, whose connection test refuses it).

`setup claude` makes no connection unless the context (`--context-id`,
else that file's `context_id`, else `KAGURA_CONTEXT_ID`) is a name, which
it resolves through `list_contexts` on that key and URL, as the Python
CLI 0.44.0 does (python-sdk#309): any value but a UUID in the dashed form
(a dashless 32-hex one included) up to 100 characters is trimmed and
matched by id or exact name on the first page, then by exact name on
every page, with `name_contains` and the cursor when the first page says
`has_more` (memory-cloud 0.73.0 / 0.82.0; an older server's one reply is
the whole list), at most 50 pages, and the context's id is written. A
value no page matches, or a longer one, is still written, trimmed, after
`Warning: no context named 'NAME' is visible to this credential; using it
as a raw context id.` on stderr when it is not a UUID, although the
server takes only a UUID there, so later commands refuse it. Pages that
do not add up (`Setup failed: …`) and a failed request (`Authentication
failed: …` or `Cannot connect to …` with Python's hints, else
`Connection failed: …` on the first page) stop setup (exit 1) before
anything is written or run, as does a blank key, which the lookup never
replaces with another credential, and a context that is only whitespace
(`Invalid context_id: '' — must be alphanumeric, hyphens, or underscores
only`, Python's words); an empty `--context-id` counts as none, as in
Python. A dashed UUID is never looked up, even
one that is a context's name, which Python 0.44.0 would resolve when that
context is on its first page.

Without `--agents-md`, `setup codex`, `setup hermes` and `setup openclaw`
never see, write, print or pass the key, as in the Python CLI. The entry
names the environment variable the harness reads the key from, and the
notes say where to put it; a missing key is no error. These three write
no config file themselves: no `.kagura.json`, no `.gitignore` line, no
harness `.env`. The harness's own CLI writes the entry, or you add the
printed block. The one file they may write is the AGENTS.md export
(`--agents-md`, below), which is fetched with the usual credential: with
it, a missing credential stops setup (exit 1).

| Subcommand | How the entry is applied | Where the key goes |
|---|---|---|
| `setup claude` | `.mcp.json` (`--scope project`, the default), or `claude mcp add-json --scope user …` | `--scope project`: in `.mcp.json`; `--scope user`: `KAGURA_MCP_API_KEY`, exported where Claude Code starts |
| `setup codex` | `codex mcp add … --bearer-token-env-var KAGURA_API_KEY` (with `--oauth`: `codex mcp add NAME --url URL`, attached, when there is a terminal and no `-y`) | `export KAGURA_API_KEY=…` in the shell profile that starts Codex |
| `setup hermes` | the `config.yaml` block is printed; `hermes mcp add` is interactive, and this port never prompts (with `--oauth`: `hermes mcp add … --auth oauth`, attached, when there is a terminal and no `-y`) | `MCP_KAGURA_MEMORY_API_KEY=…` (`MCP_<NAME>_API_KEY` with `--name`) in the `.env` beside `config.yaml`, added with an editor |
| `setup openclaw` | `openclaw mcp add … --transport streamable-http --no-probe`, or `openclaw mcp set` with `--force` (with `--oauth`: the same two commands with `--auth oauth` and no header) | `KAGURA_API_KEY=…` in `$OPENCLAW_STATE_DIR/.env` (default `~/.openclaw/.env`), added with an editor |

`--api-key-env VAR` renames `KAGURA_API_KEY` for Codex and OpenClaw
(an upper-case letter or `_`, then upper-case letters, digits or `_`).
Hermes names its variable itself, so `setup hermes` refuses the option
(exit 2). The entry goes into Codex's `$CODEX_HOME/config.toml` (default
`~/.codex/config.toml`), into Hermes's `config.yaml` in `$HERMES_HOME` or
else the active Hermes profile's directory (`~/.hermes/profiles/<name>`
when `~/.hermes/active_profile` names one, else `~/.hermes`), or into
OpenClaw's `$OPENCLAW_CONFIG_PATH` (default `openclaw.json` in the state
directory). The closing notes name the command that checks it:
`codex mcp get kagura-memory`, `hermes mcp test kagura-memory` or
`openclaw mcp doctor kagura-memory --probe`. `--mcp-url` defaults to
`KAGURA_MCP_URL`, then `https://memory.kagura-ai.com/mcp`, never to a
`.kagura.json` `mcp_url`: the entry sends a key from an environment
variable, not that file's (stderr names a file `mcp_url` passed over). It is read
as a URL parser reads it, as in Python (python-sdk#279): whitespace and
control characters around it, and any tab or newline inside it, are
dropped before the checks, and the entry gets that URL. A plain `http://`
`--mcp-url` other than localhost, in any spelling, is a usage error
(exit 2), since the entry sends the key there with every request; so is
anything but an http(s) URL with a host (`--mcp-url=--help`,
`memory.kagura-ai.com/mcp`, `https://[::1/mcp`), which would go on the
harness's command line after `--url`. `KAGURA_MCP_URL` gets the same
checks, and exits 1 saying to pass `--mcp-url`. `$OPENCLAW_STATE_DIR`,
`$OPENCLAW_CONFIG_PATH` and `$OPENCLAW_WORKSPACE_DIR` are read as OpenClaw
reads them: stripped, with a leading `~` expanded.

**The OAuth URL form** (memory-cloud 0.77.0+). From 0.77.0 memory-cloud's
dynamic client registration accepts the three harnesses' own OAuth clients
on a loopback redirect
([memory-cloud#1657](https://github.com/kagura-ai/memory-cloud/issues/1657)),
so `--url-form --oauth --mcp-url https://memory.kagura-ai.com/mcp/w/<workspace-id>`
writes a URL entry with no key, no header and no key variable: the harness
registers its own client, signs in itself and keeps the token in its own
store. Setup never sees the token, never runs a harness `login`, and never
picks this form on its own. Before it detects, runs or writes anything,
a real run sends one unauthenticated `GET /api/v1/system/info` to the
`--mcp-url` server and stops (exit 1) unless it reports 0.77.0 or later; a
version setup cannot read (no answer, not a 200, unparseable) stops it
too. `--dry-run` sends no request. `--oauth` needs `--url-form` and
`--mcp-url` and refuses `--api-key-env` (exit 2).

```bash
npx kagura-memory setup codex --url-form --oauth --mcp-url https://memory.kagura-ai.com/mcp/w/<workspace-id>
```

| | The entry | Written with | Sign in | The harness keeps the token in |
|---|---|---|---|---|
| Codex | `url` only (Codex's `auth` defaults to OAuth) | `codex mcp add <name> --url <url>`, which saves the entry and then starts Codex's browser sign-in, so setup runs it attached to your terminal (its output on stderr), only with a terminal on stdin and without `-y`; otherwise it prints the table and edits nothing (`--force`: the same add, which signs in again) | `codex mcp login <name>` (`--no-browser` when the browser cannot reach the callback) | the OS keyring (`Codex MCP Credentials`; on Windows, Codex's encrypted secrets store in `~/.codex`), else `~/.codex/.credentials.json` (`$CODEX_HOME`), keyed on the entry's URL |
| Hermes Agent | `url` + `auth: oauth` | `hermes mcp add <name> --url <url> --auth oauth --connect-timeout 315`, attached, with a terminal and without `-y`: its probe runs the browser sign-in, which its default 30 s bound would cut short. Setup then reads the entry back with `hermes config get mcp_servers.<name> --json`: an entry Hermes kept, saved without `auth: oauth`, or saved disabled (`enabled: false`, after the sign-in did not finish) stops setup (exit 1) with the command that fixes it, and skips the `AGENTS.md` export | `hermes mcp login <name>` (the browser flow), or on memory-cloud 0.78.0+ `hermes mcp login <name> --flow device` (a code entered at the server's `/device` page; no loopback callback, [memory-cloud#1671](https://github.com/kagura-ai/memory-cloud/issues/1671)) | `~/.hermes/mcp-tokens/<name>.json` (`$HERMES_HOME`, or the active Hermes profile's) |
| OpenClaw | `url`, `transport: "streamable-http"`, `auth: "oauth"` | `openclaw mcp add <name> --url <url> --transport streamable-http --auth oauth`, which saves an OAuth entry without probing (`--force`: `openclaw mcp set`, even when no entry exists, where Python then uses `mcp add`) | `openclaw mcp login <name>` (`--code <code>` when the browser cannot reach the callback), then `openclaw mcp doctor <name> --probe` | its state database, `~/.openclaw/state/openclaw.sqlite` (`$OPENCLAW_STATE_DIR/state/`) |

memory-cloud's consent screen shows the client name the harness sends,
which nothing verifies: approve only a sign-in you started. For Codex,
`-c` or `--guardrails` goes on the URL as `?guardrails=`; Codex keys its
token on the URL, so changing it later means signing in again. With the
plugin's hooks on, an `--oauth` entry does not get `?guardrails=off` (the
hooks cannot read it), and setup says so. The `--guardrails` preview runs
on this CLI's own credential when that is on the `--mcp-url` server;
otherwise it names the stored profiles there and runs on the first, or,
when there is none, names the `kagura-memory auth login --server` to run
first. What Codex receives depends on the account it signed in with.

What has been checked (python-sdk#284): on 2026-09-25 each harness signed
in end to end on a `/mcp/w/<workspace-id>` URL against memory-cloud
0.78.0, through entries the Python CLI's `setup … --url-form --oauth`
wrote, and reached `tools/list`: Codex 0.157.0, Hermes Agent v2026.9.24
(the browser sign-in and `hermes mcp login --flow device`) and OpenClaw
2026.9.6. This bin writes the same entries with the same harness commands.

This package has no TOML, YAML or JSON5 parser, so it never rewrites those
files. When the harness's CLI is not on `PATH`, the block is printed on
stderr with the file it belongs in, and stdout stays one JSON document.
When Hermes's `config.yaml` already has an `mcp_servers:` key, only the
`kagura-memory` entry is printed, to go under it: a second top-level
`mcp_servers:` would replace the first, and every server in it. An entry
of the same name, which setup finds by scanning the file, stops the run
(exit 1, nothing changed) unless you pass `--force`. For Codex that holds
always; for Hermes and OpenClaw only with their CLI on `PATH`, since the
Python CLI finds their entries only through it. Without the CLI, setup
prints the block to go in place of the old entry and exits 0. A
`config.toml` that cannot be read stops `setup codex` (exit 1), as in
Python. A Hermes `config.yaml` that cannot be read, or is not UTF-8,
stops nothing: setup prints the whole block with Python's note to put
only the entry under an `mcp_servers:` key the file may have. An OpenClaw
file that cannot be read stops nothing either, since Python never reads
it, and a note says setup could not look there.
On Windows, a CLI installed only as an npm `.cmd` shim counts as not
found: Node runs one only through a shell, which would re-parse the
arguments.

With `--scope user`, the Claude Code entry does not hold the key: it
sends `Authorization: Bearer ${KAGURA_MCP_API_KEY}`, which Claude Code
fills in from its own environment each time it connects. The key is never
on the `claude mcp add-json` command line, where any local user could read
it in the process list, and never in `~/.claude.json`. Set the variable in
the environment that starts Claude Code, e.g. `export
KAGURA_MCP_API_KEY=kagura_xxx` in your shell profile; setup says whether
the current shell has it, and `doctor` warns when it is unset. It is a
separate variable from `KAGURA_API_KEY`, which the SDK ranks above
`.kagura.json` and OAuth profiles for every command. The entry is the one
the Python CLI writes, so a run of either CLI finds the other's entry up
to date. `--scope project` still writes the key into `.mcp.json`, so keep
that file out of version control (setup adds it to `.gitignore`). A
user-scope entry this CLI wrote before 0.11.0 still holds the key in
`~/.claude.json`: re-run `setup claude --scope user` with
`KAGURA_MCP_API_KEY` exported to replace it (`doctor` warns about one).

`--guardrails <context-id|off>` (memory-cloud v0.74.0+) sets the URL's
`guardrails` parameter on `setup claude` and `setup codex`. On `setup
codex`, when neither the flag nor the MCP URL (`--mcp-url` or
`KAGURA_MCP_URL`) sets one, it defaults to `off` while the Kagura
plugin's Codex hooks are on for the entry (their `config.json` names its
table in `mcp_server`, `kagura-memory` by default), and otherwise to
`-c`. With a context there, the notes give the `kagura-memory guardrails
digest … --target instructions` command, which previews what Codex
receives. Hermes and OpenClaw do not read the server's instructions.
There `--guardrails off` is refused (exit 2), and a context id is not
written, whether it comes from the flag or from the URL: one warning
names what was dropped. A first `?guardrails=off` in the URL, the value
the server reads, is kept, alone and with a warning of its own. Names
compare decoded, as the server reads them (`guard%72ails` is
`guardrails`). All of this is as in Python.

**What `tools/list` shows** (the entry's tool view). Since memory-cloud
0.93.0 a bare MCP URL lists the `core` profile, the memory loop (21 tools
on 0.141.0, 22 from 0.208.0 with `restore_memory`), and `?profile=full`
every tool (74 on 0.210.0, 75 from 0.213.0, 77 from 0.225.0). From memory-cloud
0.158.0, `?profile=google` and its alias `?profile=microsoft` list `core`
without `describe_tools` and `guide` (`?add_tools=` cannot bring them back),
with tool descriptions that name no other tool and instructions that carry
no guardrail digest. Otherwise `tools/call` is unaffected: a profile is a
view, not an authorization boundary, so an unlisted tool stays callable and
every `KaguraClient` method works on any URL — except that on a `google` /
`microsoft` URL (without a `?tools=` allowlist, which wins over the
profile) `describe_tools` and `guide` are refused at `tools/call` too, so
`describeTools()` and `guide()` throw `KaguraError` with `code`
`unknown_tool` there. The other exception is yours to choose: with
`strict=1` in the URL (memory-cloud v0.229.0+, for example
`/mcp?tools=recall,reference&strict=1`) `tools/call` refuses every tool the
same URL's `tools/list` leaves out, so a `KaguraClient` method or command
that calls one throws `KaguraPermissionError` with `details.error_code`
`MCP-STRICT-001`, and `describeTools()`, where it is listed itself,
describes listed tools only (`strict: true`). A method that reads over REST,
`listMemories` for one, is not held to it. `strict=0` is the same as leaving it out; any other value
fails `tools/list` and refuses every tool (`details.url_error`), and an
older server ignores the parameter, so there the URL is **not** strict. It
narrows what an agent can be talked into calling on that connection, not
what the credential may do on another URL. No option or flag sets it: write
it in the MCP URL, which this SDK, `setup` and the proxy pass on as written.
The `google` / `microsoft` view also trims replies: the server drops the
sentences of its own `help`, `hint` and `message` text that point at another
tool, and `recall` makes no learning writes. `--tool-profile NAME` (every harness; memory-cloud
v0.73.0+) sets `profile`, for example `core`, `full`, `google` or
`microsoft` (v0.158.0+), or `write` (v0.195.0+: only `remember`,
`remember_batch`, `update_memory` and `forget`); names are case-sensitive. The server fails
`tools/list` for a name it does not know, which leaves the harness with no
Kagura tools. Setup leaves that check to the server and refuses only a blank name
or one starting with `-` (exit 2), as Python does.
`--add-tools NAME[,NAME…]` (every harness; v0.129.0+; may
repeat) lists more tools on top of the profile: trimmed, de-duplicated,
at most 100, unknown names ignored by the server. `recall`'s
`explore_hints` need `explore` listed (v0.135.0 took it out of `core`),
so add `--add-tools explore` or use `--tool-profile full`. A `?tools=`
allowlist already on the URL wins over both, which gets a warning.
`--context CONTEXT_ID` (`setup claude`; v0.114.0+) names the connection's
default context: context-scoped tools called without `context_id` run in
it, an explicit `context_id` wins, and the default is checked like one,
so it never widens access; unlike `--context-id`, it must be a UUID.
`--notices off` (every harness; v0.161.0+) puts `?notices=off` on the URL,
so `bootstrap` replies carry no service notices (nor, from v0.213.0, Sleep's
questions). Each notice is delivered
once per person, so only an entry no person reads (a scheduled job, CI)
should turn them off; setup never writes it unasked. `off` is the only
value the server reads (any case), and any other is refused (exit 2).
Unlike a `--guardrails` context it is written for Hermes and OpenClaw too,
since the notices come in a tool reply; the plugin `server_url` that
`setup claude` prints never carries it. On
codex, hermes and openclaw a `?profile=`, `?add_tools=` or `?notices=` already in
`--mcp-url` is kept when the flag is absent, and Codex's `--guardrails`
preview repeats the entry's view (`--profile` / `--tools` /
`--add-tools`), so its truncation note names a tool the entry lists. The
keys go at the end of the query in Python's order (`guardrails`,
`profile`, `add_tools`, `context`, `notices`), replacing any value already there,
with commas left literal, as the Python CLI writes them. A `setup claude`
run that leaves out a `guardrails`, `profile`, `add_tools`, `context` or
`notices=off` value the entry it replaces had, or its `?tools=` allowlist (which goes
back on `--mcp-url`), says so in a note, reading the old URL as the
server does: the first value of each key, trimmed; a blank one, or a
`?tools=` naming no tool, is left out, as the Python CLI 0.44.0 does.
Servers older than a
parameter ignore it. `--name`, `--force` and
`--dry-run` (codex, hermes, openclaw) name the entry, replace an existing
one, and show the command or block without changing anything. A name is
1-64 letters, digits, `-` or `_`, starting with a letter or digit, as in
Python: it is a bare argument to `codex` and `openclaw`, which would read
`--help` as an option. Their `--context-id` must be a context UUID
(exit 2 otherwise, a padded or empty one included), as in Python without
`--profile`: this port lists no contexts. `--dry-run` shows one not in
the dashed form (dashless, `{braced}`, `urn:uuid:`) as `<UUID of context
VALUE>`, as Python 0.44.0 does.

**The AGENTS.md export.** `--agents-md [PATH]` on `setup codex`, `setup
hermes` and `setup openclaw` (memory-cloud v0.74.0+) fetches the
context's tool guardrail export block (`MemoryClient.getGuardrailDigest`)
and splices it into a file the harness loads every session, between its
`kagura-memory:guardrails` marker lines: an earlier block is replaced in
place, an unchanged set rewrites nothing, and the rest of the file is
kept, line endings and a symlink included. Without PATH the file is the
harness's own: `$CODEX_HOME/AGENTS.md` (`AGENTS.override.md` when that
exists); for Hermes the file Hermes loads from the current directory, found as
Hermes finds it: the nearest `.hermes.md` or `HERMES.md` up to the git
root (an empty one ends that search), else this directory's
`AGENTS.override.md`, `AGENTS.md` or `agents.md` (a new `AGENTS.md` when
only a parent directory's loads), else its `CLAUDE.md` or `claude.md`,
else a new `AGENTS.md`, so your own file keeps loading. With only Cursor
rules (`.cursorrules`, `.cursor/rules/*.mdc`) there is no default, since a
new `AGENTS.md` would stop Hermes loading them: `--agents-md` then needs a
PATH (exit 1, nothing run), and a dry run says the export is not offered;
for OpenClaw `AGENTS.md` in its workspace,
`$OPENCLAW_WORKSPACE_DIR`, else `workspace/` in the state directory. A
leading `~` or `~/` in PATH is expanded to your home directory (a
`~user` is left as written, as in the Python CLI), and missing
directories are created. The context is `--context-id`, else a
`--guardrails` context UUID, never the
URL's `?guardrails=` or `.kagura.json`; without one, `--agents-md` is a
usage error (exit 2). The block is fetched on the usual credential chain
(`KAGURA_API_KEY`, the OAuth profile, `.kagura.json`), which setup
settles before it runs anything, a dry run included: no credential, or
one for another server than the entry's, stops setup (exit 1) with
nothing run. The export comes after the entry is applied or printed.
`wrote` lists the file, and the notes carry Python's lines: the refresh
command (`kagura-memory guardrails digest <ctx> --out <file>`), a warning
past the 32 KiB Codex reads or the 20,000 characters OpenClaw reads, and
Hermes's prompt-injection note. An empty digest removes an earlier block,
as `guardrails digest --out` does, and otherwise writes nothing, creating
no file or directory. A failed export prints the report, then the error
(exit 1). `--dry-run`
names what the export would do to the file (create it, append the block,
replace the block, or update a file it cannot read). On Hermes and
OpenClaw a run without the export ends with Python's "Re-run with
--agents-md --context-id <id> …" hint, except where Hermes has no default
file.

Claude Code uses the `kagura-memory` entry from the strongest scope
(local > project > user). It keys local scope by the git repository root
(a linked worktree's main working tree), and takes project scope from the
closest `.mcp.json` that defines the entry, in the directory it runs in or
any parent; `setup claude` and `doctor` read them the same way.
`setup claude` writes nothing when a stronger scope already defines one,
and prints the `claude mcp remove --scope …` command for it, after a `cd`
into the directory that command must run in when that is not the current
one. An entry the new one hides, in a weaker scope or in a parent's
`.mcp.json`, is noted. Messages name `~/.claude.json` by the file actually
read: `$CLAUDE_CONFIG_DIR/.claude.json` when that is set.
With `--scope user`, an identical user-scope entry is left as it is and a
different one is replaced: `claude mcp remove` runs before `claude mcp
add-json`, and if the add then fails, the old entry is put back. An old
entry that holds a key (as this CLI wrote before 0.11.0) is never put
back, since that would pass the key on a command line; when it is not put
back, or putting it back fails, setup prints the command that re-adds it,
the key masked as `<your-api-key>`.
Without `claude` on `PATH`, `--scope user` prints the commands to run, and
where to set `KAGURA_MCP_API_KEY`, and writes nothing, unless the
user-scope entry is already identical. When `claude plugin list --json`
shows the Kagura Memory plugin enabled, the notes list the plugin settings
to enter, and say that the plugin has one guardrail context for every
project and authenticates only with a user API key. The printed
`server_url` is the MCP URL without its query, except that `guardrails=off`
stays and, from memory-cloud v0.149.0 and the plugin of that release,
`context=<id>` stays when the MCP URL's first `context=` is the context
printed as the plugin's `context_id` (both in the plugin hook's dashed UUID
form, equal in any case; written lower-case): the plugin's SessionStart hook
then tells the model the default context, so it needs no `list_contexts`
call. When setup has no plugin context (no `-c`, no `context_id` in the
project's `.kagura.json` and no `KAGURA_CONTEXT_ID`), the context is not a
dashed UUID (a name, or a dashless, braced or `urn:uuid:` spelling, which the
hook does not accept), or the `context=` names another context, the
`context=` is dropped. A plugin before v0.149.0 ignores it. `setup claude` writes
`.kagura.json` and the MCP entry only; it installs none of the Python
CLI's hooks or `/kagura-recall` and `/kagura-remember` commands. Their
flags (`--[no-]session-hook`, `--[no-]sync-hook`, `--[no-]commands`) and
`--no-auto-context` are accepted, so a script written for the Python CLI
still runs, and change nothing. `doctor` reports the entry Claude Code
uses in the current directory, with its scope and file, and warns about
each entry that one hides. It also warns when a header of that entry
sends a `${VAR}` that is unset in the current environment, or when that
entry is in user or local scope and holds the key itself, in
`~/.claude.json`, saying how to replace it; and for a
`kagura-mcp` stdio entry (the Python CLI's `--profile` form) checks that
`kagura-mcp` is on `PATH`. For a `type: "url"` entry, which earlier
releases wrote and Claude Code skips, it names the fix for the entry's
scope.

**Not ported.** `kagura ingest` needs the text-extraction pipeline (PDF,
Office, EPUB, audio), which does not exist in this package and would cost
the zero-dependency promise; use the Python CLI for it. The Claude Code
extras of `kagura setup claude` are not ported either: its SessionStart
and PostToolUse hooks and its `/kagura-recall` and `/kagura-remember`
commands. `setup claude` here writes `.kagura.json` and the MCP entry
only, and takes their flags as inert (see above).

Nor are the skills of the Python CLI's Claude Code plugin, such as the
`memory` skill of 0.42.0 (python-sdk #248), which walks an agent through
`remember`, `recall`, `reference`, `update-memory` and `forget` and their
`--details`/`--location` rules: this package ships no Claude Code plugin.

Every other command of the Python CLI 0.44.0 is here, with the
differences in options and output this section lists: all but
`bootstrap`, `changes` and `list` as of 0.12.0
([#57](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/57)),
and those three, which the Python CLI added in 0.44.0, as of 0.15.0
([#86](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/86)).

**Only in this bin.** `secret keygen --reveal`: keygen prints the private
key (see key custody below) and refuses to print it to a terminal without
`--reveal`. `-c` is short for `--context-id` on every `setup` subcommand.
`auth refresh --no-browser`: a refresh that widens
`--scope` re-runs the device flow here too, and this skips opening the
browser, as on `auth login`; Python's `auth refresh` takes only
`--profile` and `--scope`. `-h` is short for `--help` everywhere, where
the Python CLI takes only `--help`. `setup codex`, `setup hermes` and
`setup openclaw` still
accept `--api-key` and `--project-dir`, which they took before 0.11.0, so
older scripts still run. Neither does anything now, and a note says so.
`--api-key` beside `--profile` is still the usage error (exit 2) it was,
with `--url-form` too.

**Five deliberate divergences.**

- `secret` needs the optional `age-encryption` peer (`npm install
  age-encryption`), exactly as Python's `[secret]` extra works. Key
  custody differs: Python uses the OS keychain via `keyring`, which has no
  zero-dependency equivalent in Node, so this CLI reads the age identity
  from `KAGURA_AGE_IDENTITY` or `KAGURA_AGE_IDENTITY_FILE` and fails
  closed when neither is set. **A key custodied by the Python CLI is not
  readable here, and vice versa.**
- `setup … --profile` (the OAuth path) writes an entry that launches
  Python's `kagura-mcp` stdio proxy, which this package does not install.
  Every `setup` subcommand reports the fact, and names the Python CLI's
  `kagura setup <harness> --profile` command, instead of writing a config
  that would fail at launch. The `--api-key` path of `setup claude` works
  here, and so does the URL form of the other three. With `--url-form`,
  those three ignore `--profile`, with a note: the Python CLI uses it
  there to check the login, list contexts and fetch the `AGENTS.md`
  export with that profile alone. This port lists nothing and checks no
  login, and fetches the export on the usual credential chain, where
  `KAGURA_PROFILE` picks a profile.
- `config show` does not reproduce Python's key mask
  (`key[:8] + "..." + key[-4:]`), whose halves overlap below 12 characters
  and print the whole secret twice.
- `--progress rich`, and `-v` without `--progress`, print the Python CLI's
  `→` / `✓` / `✗` lines as plain text, the text Rich writes when stderr is
  not a terminal: no colours even on a terminal, no wrapping at its width,
  and no Rich markup, so `report[bold].pdf` prints as written (Rich drops
  the `[bold]`, and a `[/…]` in an error message makes it fail). `-vv` and
  `-vvv` show one line per detail or debug event, where Rich draws a panel;
  neither command emits one. `--progress json` is the same NDJSON.
- The MCP-backed commands (`recall`, `guardrails load`, `measure`, …),
  the REST ones and `doctor` send an OAuth profile's token to that
  profile's own server and `KAGURA_API_KEY` to `KAGURA_MCP_URL`, else the
  default, with or without a `.kagura.json`; a file's `mcp_url` goes only
  with that file's own `api_key`.

**`setup codex`, `setup hermes` and `setup openclaw`** also differ from
the Python CLI in these ways, each on purpose:

- Every entry here is the URL form, so `--url-form` is accepted and
  changes nothing by itself (`--oauth` needs it, as in Python), and
  `--mcp-url` falls back to `KAGURA_MCP_URL`, then the default, where
  Python requires it (not with `--oauth`); never to a `.kagura.json`
  `mcp_url`. Without `--mcp-url`, a `.kagura.json` that cannot be loaded
  stops setup (exit 1); with it, setup goes on with a note, as Python
  never reads that file.
- `-c` must be a context UUID with `--url-form --profile` too (exit 2),
  where Python looks a name up through the profile.
- `setup hermes` never runs `hermes mcp add` for the API-key form, which
  prompts for the key; it prints the block, as Python does under `-y`.
  With `--oauth` it runs it attached, as Python does.
- So nothing is read back with `hermes config get` for that form either:
  the Python CLI 0.41.1's stops after the add (an entry Hermes kept in
  place of the one asked for, an entry saved disabled, which points to
  `hermes mcp test`) and its warning for a URL entry saved without an
  `Authorization` header cannot arise for the printed block.
- An existing entry is found by scanning the file, and not described by
  kind. A readable but malformed `config.toml` does not stop
  `setup codex`.
- On Codex, a `?guardrails=` already in the MCP URL (`--mcp-url` or
  `KAGURA_MCP_URL`) beats the hooks and `-c` defaults.
- Nothing prompts here (setup only hands the terminal to an `--oauth`
  `codex mcp add` or `hermes mcp add`), so `--agents-md` always needs a
  context, and the export is never offered: a dry run of Hermes or
  OpenClaw says "not offered: this port never prompts" (or "not offered
  with -y").
- When the export credential is for another server, the message
  says what moves it here, where Python's points at `--profile`: for
  `KAGURA_API_KEY`, which outranks every profile, `KAGURA_MCP_URL` or
  unsetting the key; otherwise `KAGURA_PROFILE`.
- File errors of the export are Node's words, not Python's `[Errno …]`.
- Output is one JSON document on stdout, with Python's sentences in
  `notes` and the block on stderr. A non-ASCII URL is written as UTF-8
  where Python writes `\uXXXX` escapes; both are valid.
- `--oauth`: a harness CLI run attached writes its output to stderr, so
  stdout stays one JSON document. The server-check refusal ends "Use
  --url-form with an API key instead (no --oauth).", where Python also
  offers its stdio entry, which this bin cannot write. The Codex hooks
  warning appears only when the plugin's hooks are on for the entry (this
  bin does not read an existing entry's bearer), and setup does not ask
  "Write the --oauth entry anyway?": it warns and goes on, as Python does
  under `-y`. The `--guardrails` preview never names `--profile`, which is
  inert here, and also names a `.kagura.json` that is JSON but not an
  object, which every command of this bin refuses (Python's loader takes
  one). Sentences Python wraps at 78 columns are one line here.

Some small divergences run the other way: this CLI refuses what click
would accept.

- `--profile=` and `--scope=` reject an explicitly empty value. An empty
  profile name would create a nameless profile and an empty scope would go
  to the server verbatim. Other options take `--flag=` as Python does,
  apart from `--external-id=` in the `update-memory` case below.
- `context update --lock --unlock` is a usage error (exit 2, "mutually
  exclusive; pick one"), where click takes whichever flag comes last.
- `--rerank --no-rerank` is the same usage error, on `recall` and on
  `context search-config`, and so is `--content-chunks
  --no-content-chunks`.
- `auth logout --all --profile NAME` is the same usage error, where click
  ignores `--profile` and logs out every profile.
- `update-memory --dismiss-supersede-candidate`, and the other flags
  that need `--memory-id` (`--accept-supersede-candidate`,
  `--merge-details`, `--details-patch`, `--add-tag`, `--remove-tag`,
  `--expected-version`), exit 1 beside any `--external-id`, before
  anything is sent. The Python CLI refuses only a non-empty one, and sends
  an empty `--external-id=` to the server beside `-m`, which refuses both
  ids; this CLI refuses that too, as `updateMemory` does.
- `-k=5` (a short option, `=`, a value) reads `5`, where click reads `=5`
  as the value and then refuses it.
- An option that takes a value does not take a following argument that
  begins with a dash and is not a number (a lone `-` is still a value):
  `--name-contains -auth` is a missing value here (`Error: Option
  '--name-contains' requires an argument.`), where click takes `-auth`.
  Write `--name-contains=-auth`. A number is anything `float()` reads,
  so `-١` is one. `auth login --invite` is the exception, since an invite
  token may begin with a dash.
- An id the command puts in a URL path, `FILE_ID` (`files delete`, `files
  download-url`), the resource id (`-r/--resource-id` of `resource stats`,
  `indexer-status`, `schema`, `ingest`, `ingest-batch` and `import`, and
  `resource events RESOURCE_ID`) and `USER_ID` / `--user`, is refused when
  it is `.`, `..` or empty (exit 2, `Invalid value for 'FILE_ID': '..' is
  not a valid file id.`), before anything is read or sent. The Python CLI
  sends it, and URL resolution then drops or climbs the segment: `files
  download-url ..` asks for `/api/v1/download-url`. (From 0.41.1 it
  refuses a `USER_ID` as this bin does.) Any other id is sent
  percent-encoded as one segment, so a `/`, `?` or `#` in it stays in the
  id rather than reaching another route or replacing the query
  (`files delete 'x?workspace_id=…'`).

**Differences from the Python CLI 0.42.0–0.44.0 in what those releases
added**, each on purpose or out of reach:

- `update-memory --details` and `remember --details` refuse a `NaN` or
  an infinity in the object (`Out of range float values are not JSON
  compliant: nan`, exit 1, Python's line) before the context is looked
  up; the Python CLI reads the object as JSON and fails only when it
  sends it, so without a context it reports that first. (`--details-patch`
  refuses it where Python does, never sending a `null` that would delete
  the key.) Text that is not JSON at all gets Python's `json` module's
  message, as `list --filters` does.
- `update-memory --merge-details` prints the size of a bounded
  `reference` reply when `details_total_chars` is a whole number sent as a
  float (`24000.0`), which Python leaves out: JSON.parse cannot tell it
  from `24000`.
- A message of `update-memory` (0.44.0) that names a command says
  `kagura-memory reference`, where the Python CLI's says `kagura
  reference`.
- `getServerInfo`, `checkServerVersion`, `getEmbeddingStatus`,
  `getMemoryStats`, `findDuplicates` and `listEmbeddingModels` check the
  body against the Python model and return it as the server sent it:
  keys the model does not have stay, and a lax value such as `"3"` for an
  int is not converted, where Python returns the model.
- `getMemoryStats` accepts rows without `use_count`, which memory-cloud
  v0.34.0 and later never send. The Python SDK's model (0.44.0 too) still
  requires it, so it refuses every non-empty page
  (`memories.0.use_count: Field required`).
- `listMemories` returns its body unchecked. The Python SDK has read it
  through `MemoryListResponse` since 0.40.0.
- The kept Hermes OAuth entry of 0.41.3 (python-sdk #287) cannot arise
  here. In Python it arises when the API-key form runs `hermes mcp add`,
  its overwrite prompt is declined, and an `auth: oauth` entry at the
  same URL stays in place. An `--oauth` request already matches that
  entry, so it never stops there. This port's API-key form never runs
  `hermes mcp add`: it prints the entry to put in place of the existing
  one, as Python does under `-y`.
- `sleep rollback` prints one line the Python CLI 0.44.0 does not:
  `related_indexes_reverted` in the summary, after `points_requeued` (0
  when the server sends no key). It is the counter memory-cloud v0.153.0
  added for its opt-in Sleep related index, printed here as the Python CLI
  prints it from 0.46.0; the rest of the output is 0.44.0's.
- `files list` and `files upload` print a file's `scan_status`, after
  `context_id`, when the server sends it (memory-cloud v0.160.0+), which the
  Python CLI 0.44.0 drops; a reply without it prints as 0.44.0 prints it,
  with no such key. `files download-url` on a file the malware scan holds
  or blocked prints one line more under the error: how long to wait and to
  run the command again, or that the file cannot be downloaded (the
  wording of the Python SDK's
  [#337](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/337)).
- `bootstrap` prints the `notices` block (memory-cloud v0.161.0+) right
  after `status` when the server sends it, which the Python CLI 0.44.0
  drops (memory-cloud has then already counted the notices as delivered); a
  reply without it prints as 0.44.0 prints it, with no such key, and an
  unreadable block prints `null`.
- Three newer reply fields print only when the server sends them, which
  the Python CLI 0.44.0 drops: `resource indexer-status` prints
  `pending_events` (memory-cloud v0.186.0+) after `recent_events`; `sleep
  history` and `sleep report` print a run's `budget_limited_phases`
  (v0.186.0+) after `source`; and `sleep rollback` prints
  `supersede_links_reversed`, `supersede_links_kept` and
  `supersede_candidates_restored` (v0.188.0+, sent only for a run with
  `apply_supersede` actions) after `related_indexes_reverted`. A reply
  without them prints as before, where the Python CLI 0.52.0 prints its
  defaults (`null`, `0`).
- Three more print only when the server sends them (memory-cloud v0.213.0+),
  which the Python CLI 0.44.0 drops: `bootstrap` prints the `questions`
  block after `notices` (or `status`), an unreadable one as `null`; `sleep
  report` prints `withheld` after `note`; and `sleep rollback` prints
  `lane_picks_reversed`, `lane_picks_kept`, `lane_evictions_kept`,
  `lane_questions_withdrawn`, `lane_questions_kept`, `lane_answers_kept`,
  `bundles_reverted` and `bundles_kept` before `errors`, an unreadable
  counter as `null`.
- `forget` prints one note on stderr after the reply when the server sends
  `context_mismatch` (memory-cloud v0.211.0+), naming the context the
  memory was deleted from and the one the call named; the Python CLI
  0.57.2 does not read the field and prints no note. The reply on stdout
  is printed as before.

**`guardrails load` and `guardrails digest`** (memory-cloud v0.74.0+)
take the context as an optional argument, else `context_id` from
`.kagura.json`. `load` calls the MCP `load_guardrails` tool and prints the
set as the Python CLI prints it: the model's sixteen keys in its order
(`context_summary_omitted` last, `false` when the tool sends none),
without the `context_display_name`, `context_is_private` and
`context_is_locked` the tool adds, each item's eleven keys, and `null` for
a `tool_trigger` the Python SDK cannot read (`match: null` is filled in
when a trigger has none). A set missing a required field, a truncation
flag above all, is refused with the Python SDK's `KaguraResponseError`
text (exit 1) rather than printed as complete. `--cap` takes 1-1000.
`digest` reads the REST digest route with the credential chain (an API
key or an OAuth profile) and prints the text: the `AGENTS.md` export
block, or with `--target instructions` the MCP server instructions this
credential would receive, where `--profile`, `--tools` and `--add-tools`
(memory-cloud v0.129.0+; comma-separated, may repeat) repeat an MCP URL's
`?profile=`, `?tools=` and `?add_tools=`; without them, memory-cloud 0.93.0+
previews the `core` view a bare URL lists. `--profile` takes `full`, `core`,
`google` or `microsoft`; for the last two (v0.158.0+) the preview is that
view's base text, with no digest. A context with no tool guardrails prints
nothing, and says so on stderr. With `--out FILE`, it splices the block
into FILE between its marker lines: an earlier block is replaced in place,
an unchanged set rewrites nothing, and an empty set removes an earlier
block. It then prints one JSON line, `{"path": …, "status":
"written"|"unchanged"|"removed", "tool_triggered_version": …}`, with the
path as Python's `pathlib` writes it (`./x/../X.md` reads `x/../X.md`).
As in Python, `--out` does not expand `~`, never creates a missing parent
directory, and keeps a symlink, the file's mode and its line endings.
Beside JSON's `1` for Python's `1.0` (an `importance`), two differences
remain: an item's `created_at` / `updated_at` is printed as
the server sent it, where Python reformats it and refuses one it cannot
parse; and a failed read or write of the `--out` file reads in Node's
words (`ENOENT: no such file or directory, open '…'`) rather than
Python's (`[Errno 2] No such file or directory: '…'`).

**`sleep history` and `sleep report`** print what the Python CLI prints:
`{"reports": […]}` and the report, each read through the Python SDK's
model (`SleepReport`, `SleepReportDetail`) — its keys in its order, its
default for a key an older server leaves out (`source: null`,
`actions_has_more: false`, an action's `details_omitted: false`), a
timestamp in pydantic's form — and a report the model refuses exits 1
with its `KaguraResponseError` text. `history --source
sleep|analysis|all` (memory-cloud v0.138.0+) lists Sleep runs (the
server's default), the rows Memory Analysis writes for its LLM spend, or
both. `report --actions-limit N` (1-200; the server's default is 50) and
`--actions-cursor C` (memory-cloud v0.82.0+) page the audit log: while
`actions_has_more` is true, pass `actions_next_cursor` as
`--actions-cursor`. `report`'s `CONTEXT_ID` is kept for compatibility
and not sent: the server finds the run by `REPORT_ID`.

```bash
npx kagura-memory sleep history <context-id> --limit 5 --source all
npx kagura-memory sleep report <context-id> <report-id> --actions-limit 100 --actions-cursor <cursor>
```

**`doctor`** checks the credentials, the `kagura-memory` entry Claude Code
uses, the optional `age-encryption` peer and the age identity, then the
server, whose checks are the Python CLI's: `Server reachable`, then
`Version: <version>` by the same comparison `checkServerVersion` makes
([#66](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/66)).
The version passes at or above `MIN_SERVER_VERSION` (0.75.0), fails below
it (`Version: 0.74.0 is below minimum 0.75.0`, a pre-release of 0.75.0
included) and is `info` when it cannot be compared (`main-abc123`, `0.78`).
An unreachable server fails with `Server unreachable: …`, and an OAuth
profile the REST route refuses is `info`, in Python's words. The
`/system/info` body is read through Python's `ServerInfo` model, and one
it refuses (no `name`, a `version` that is no string) fails as the Python
CLI 0.42.0 fails it: `Server answered, but the SDK could not read
/api/v1/system/info: KaguraClient.get_server_info: unexpected server
response for ServerInfo (…). The server may be newer than this SDK;
upgrading kagura-memory may help.` Any other error from the probe, such
as a 429, fails the check with its own message (`Rate limit exceeded (HTTP
429): …`). A body that is not JSON is still `Server unreachable: Invalid
response format: …`, in the words of Python's `json` module (`Expecting
value: line 1 column 1 (char 0)`), since the body is read as `json.loads`
reads it. A credential
that does not resolve fails the auth section with Python's
`Authentication could not be resolved: …` and skips the server check
(`info`), as in Python. The credential is resolved as a bare client
resolves it, as in Python: `KAGURA_API_KEY`, then the OAuth profile
(`--profile NAME`, `KAGURA_PROFILE` or the default; an empty `--profile`
is the default), then `.kagura.json`. A selected profile that does not
exist fails the auth section once, with the resolution's message, and
with `KAGURA_API_KEY` set an expired or missing profile is no failure, as
in Python, whose warning is that the key shadows the profile. A static
key that does not start with `kagura_` gets Python's auth warning
(`Unusual API key shape: <first 8>...<last 4>. This value does not look
like a Kagura API key (kagura_…); the server routes bearer tokens by
shape, so an OAuth token passed as an API key is a 401.`): from
memory-cloud v0.119.0 the server looks a `kagura_` bearer up only among
API keys and any other one only among OAuth tokens, so an OAuth token
configured as the API key is refused. It is a warning, so the exit code is
unchanged, and only the redacted preview is printed. A resolved
MCP URL that is not HTTPS is a warning and the server is not contacted
(`Server connectivity check skipped because the MCP URL is insecure`),
whichever source it came from:
an OAuth profile's URL, `KAGURA_MCP_URL`, or the `mcp_url` of the
`.kagura.json` the credential resolved from (exit 0, as in Python). One
remaining difference: a plain-HTTP `.kagura.json` `mcp_url` that the
credential does not use, because `KAGURA_API_KEY` or an OAuth profile
brings its own URL, still fails the `mcp` section here (`mcp_url is not
HTTPS: …`, exit 1), since `setup claude` would refuse that URL; the
Python CLI's `doctor` never reads the file's `mcp_url`. Such an unused
`mcp_url` is also named on stderr, as every command names it.

The last section, `tools` (Python 0.43.0's, python-sdk#300), is the
`tools/list` view of the CLI's MCP URL, asked on the server check's own
client: `tools/list on the CLI's MCP URL: 21 tools (profile core
(default))`. The URL's query is read as the server reads it (the first
value of a key wins): `profile full`, `+ add_tools explore, list_edges`
for an `?add_tools=`, `tools allowlist recall,remember` for a `?tools=`
(which beats the other two), and `profile core (default)` without
`?profile=` on memory-cloud 0.93.0+ (`no ?profile=` on an older server,
or when the version is unknown, as after the OAuth `info` line). A
`tools/list` that fails fails the check, never doctor, with the view in
the message (`tools allowlist (empty)` for a `?tools=` naming no tool, and
`profile (empty)` for a blank `?profile=`, both of which the server
refuses), and so does a reply that is no `tools/list` result, with
`getToolDefinitions`' `KaguraResponseError` message; a 401 for a static key without the `kagura_` prefix carries the
bearer-routing hint above. It is skipped when the server check fails or
finds the server below the minimum. A Claude Code entry's own tool view
(its URL's query) is not this one. `--json` details carry `mcp_url`, the
view and `tool_count`.

`--json` prints Python's shape, with `details` on every check (`{}` when
there are none). Any failed check exits 1.

**Sign-in rate limit.** memory-cloud v0.76.0 and later limit device sign-in
requests per client address. When the server refuses one with HTTP 429,
`auth login` says so and how many seconds to wait (from the `Retry-After`
header, 60 when it is missing or not a number of seconds), with the
server's reason, when it gives one, on the next line.
`login()` and `authorizeDevice` throw the same message as a
`KaguraAuthError`.

**`auth` subcommands.** Each takes only the options it reads, as in the
Python CLI: any other is refused with click's `Error: No such option: --x`
(exit 2), except `--invite`, which every subcommand but `login` refuses
with `--invite applies only to 'auth login'.` (exit 2, where click says
`No such option: --invite`), with a value or without and before
`--help`, as click's error would be, so that a token beginning with a
dash is not read as options. `--help` lists only a subcommand's own
options. `auth status` ends with the `kagura-memory` entry Claude Code uses in the
current directory and each entry it hides, in the Python CLI's words
(nothing when no scope defines one). `auth list --json` emits Python's fields per profile (`profile`,
`default`, `user_email`, `workspace_name`, `workspace_id`, `server`,
`scope`, `expired`, `refreshable`, `expires_at`), never a token, and `[]`
when there is none, with non-ASCII escaped as `\uXXXX`, as Python's
`json.dumps` default writes it. `auth list` and `auth status` without
profiles exit 1. `auth logout`
revokes the profile's refresh token on the server, as Python 0.43.0+
does, and then its access token, before it deletes the profile; on
memory-cloud v0.82.0+ revoking the refresh token revokes the access token
issued with it too
([memory-cloud#1741](https://github.com/kagura-ai/memory-cloud/issues/1741)),
while an older server revokes only the token sent. Up to 0.14.1 it
revoked only the access token, which left the refresh token valid. The
revoke is best effort: the profile is deleted even when it fails, with
Python's warning (with `--all`, silently, as in Python). It notes when
`KAGURA_API_KEY` is still set. Its lines read `Profile 'NAME' removed.`
and `All profiles removed.`, where Python prints `✓ Profile 'NAME'
removed.` and `✓ All profiles removed; ~/.kagura/credentials.json
deleted.`, and that note says `kagura-memory commands` where Python's
says `kagura commands`. Unlike the Python CLI, it also revokes the
access token, which Python leaves valid until it expires on a server
before v0.82.0; it asks before removing anything unless
`--yes` (`-y`) is given, rather than refusing `--all` without it; a
logout that names no profile succeeds when nothing is stored, so
`logout --yes` stays idempotent in setup scripts; and `--all` with
`--profile` is a usage error (exit 2), where Python ignores `--profile`
and removes every profile. `auth login` with both `--read-only` and
`--scope` exits 1, as Python does. `auth use NAME` prints Python's line,
`Default profile set to '<name>' (workspace '<workspace>').`, and a note
when `KAGURA_PROFILE` is set and still overrides the new default; an
unknown name exits 1 and lists the stored profiles, and a missing or
extra argument is a usage error (exit 2).

**`workspace member|invite` and the `auth` key commands** (memory-cloud v0.42.0+)
manage a workspace's members, invitations and member API keys:
`workspace member list|add|set-role|remove`, `workspace invite
create|list|revoke`, and `auth create-key|list-keys|revoke-key`, which
mint, list and revoke a key for another member. The server takes only
the workspace owner's static API key here; an OAuth profile gets an
access-denied error that says so. As in the Python CLI, the workspace
comes from the same source as the key
([#115](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/115)):
`-w/--workspace` when given, else the OAuth profile's workspace, else
`context_id` in the `.kagura.json` that holds the key. A `KAGURA_API_KEY`
key needs `-w`, since nothing binds it to a workspace:
`KAGURA_API_KEY=<owner key> kagura-memory workspace member list -w
<workspace-uuid>`. An empty or `auto` `-w` is refused (exit 1) rather
than falling back to the source's workspace. `member remove` and `auth
revoke-key` ask first, naming the workspace, unless `--yes` (`-y`).
`create-key` prints the key, and `invite create` the invitation URL,
once on stdout, after a warning on stderr. `list-keys` and `invite list`
never show either; their `--json`, like `member list --json`, prints
the Python model's fields in its order, `null` or `false` for what the
server left out, and drops any other; a key's `issued_by_other`
(memory-cloud v0.196.0+: issued by an account other than its holder, so it
reaches none of the holder's private contexts and administers nothing) is
printed only when the server sends it. A key's or invitation's `id` is
read as the model's `int | str`, as in `WorkspaceClient.mintMemberKey`:
the opaque `akey_…` / `winv_…` id of a memory-cloud v0.89.0+ server is
printed as the string (a numeric string such as `"7"` stays a string),
an older server's integer as the integer, and the tables widen the ID
column to the longest id. A record the model refuses (a
required field missing, a scalar, list or mapping of the wrong type)
exits 1 with its `KaguraResponseError` text; timestamps are printed as
the server wrote them. `--role` matches exactly, as
click's `Choice` does (`Admin` is refused). As in the Python CLI (0.41.1+):
a workspace that is not a UUID is refused before `member remove` or
`revoke-key` asks, and the question names it in canonical form; each
`invite create -c` must be a context UUID (exit 2, `Invalid value for
'--context' / '-c': 'x' is not a valid context UUID.`, before anything
is read) and is sent in canonical form; a user id of `.`, `..` or
nothing (`USER_ID` or `--user`) is refused (exit 2) before anything is
asked or sent; a `context_id` in `.kagura.json` that is not a string
reads as absent; and an invitation with no email prints `-`, as
`invite list` does. When more than one of these is wrong, the error
names them in declaration order (`EMAIL`, `--role`, `-c`,
`--expires-days`), where click names whichever comes first on the
command line.

**`measure record`, `measure series`, `measure metrics` and `measure list`**
take the context as their first argument, never from `.kagura.json`: an
observation recorded in the wrong context cannot be deleted. As in the
Python CLI, a negative VALUE needs no `--` (`measure record <context-id> pnl_usd -120`). The price is
that `record` reads any option it does not declare as an argument: after
VALUE it is an extra argument, and in the CONTEXT_ID or METRIC slot it is
refused as `No such option: <token>`, even after `--`, as the Python CLI
refuses it. These errors name a `--name=value` token `--name`, as every
other command does, where click prints the whole token: the value may be
a key. `--period` and `--agg` match exactly (`Week` is refused).
When both are bad, the error names `--period`, where click names
whichever comes first. The result prints as the Python CLI prints the
model: its keys in its order, and `unit` `null` when there is none. A
whole-number float prints without its `.0` (`72` for `72.0`).
`measure metrics` and `measure list` (memory-cloud v0.225.0+) print one page;
go on with `--cursor <next_cursor>` and the same filters.

#### Signing up with an invite

On a deployment that admits new accounts only by beta invite, pass the
invite to `auth login`, either as the bare token or as the
`https://…/join/<token>` link it arrived in:

```bash
npx kagura-memory auth login --invite <link-or-token>
```

Without it, a new user who starts from `auth login` is refused at sign-up:
the approval page sends a signed-out visitor to the login page, which does
not carry an invite. With it, once the device code is issued, the CLI asks
the server how to present the invite (`GET /api/v1/system/info`, which
takes no credentials, allowed 5 seconds):

- **The server supports the hand-off** (memory-cloud 0.76.0 or later,
  `v0.76.0` and build suffixes included; a pre-release of 0.76.0 such as
  `0.76.0-rc1` comes before it, as in the Python CLI): one link,
  `<frontend>/join/<token>?return_to=%2Fdevice%3Fuser_code%3D<code>`, that
  signs up with the invite and lands on the approval page with the code
  filled in. The browser opens that link. Below it, "If you land on the
  dashboard instead, approve here:" and the approval URL cover a user who
  is already signed in.
- **An older or unrecognised version, or the check failed**: two steps, in
  order. The plain `/join/<token>` link, which the browser opens, then the
  approval URL, and how long the code stays valid.
- **The server does not take invites** (a `features` object without
  `beta_invites: true`: invites are turned off, or the server is older than
  memory-cloud 0.70.0, which has no `/join`): a one-line note, then the
  ordinary prompt. A body
  with no `features` object says nothing about invites, so the version
  decides.

`<frontend>` is the device response's approval URL with its final
`/device` removed, so a frontend under a base path gets its `/join` beside
its `/device`. When that URL does not end in `/device`, the CLI does not
guess where `/join` lives: it takes the two steps, with your own link as
step 1, or tells you to open the invite you were sent when you gave a bare
token. It takes the two steps too when memory-cloud's `/join` would drop
the `return_to` (a path starting with `//`, as a frontend URL configured
with a trailing slash produces, or one holding a backslash or a control
character), which would otherwise leave the new user on the dashboard.

The invite is checked before any request. A malformed one exits 2 with
`Error: Invalid value for '--invite': <reason>`, the Python CLI's reason,
which never quotes the value. A pasted link must be written out in full,
`https://<host>/…/join/<token>` (a browser would repair `https:/host/…`;
the CLI does not), and must be HTTPS, as `--server` must (plain HTTP only
on localhost). A `/join` link is never built on a plain-HTTP frontend: the
token would travel in the clear. A link for a different server than the one
being logged into aborts before the server is asked about invites and
before the device code is polled, so no profile is written; the error
suggests logging in with `--server` instead. The token is never saved, in
`credentials.json` or anywhere else, and never appears in an error message:
it is printed only inside a link. Every other `auth` subcommand rejects
`--invite` with exit 2 rather than ignoring it. `--no-browser` works as it
does without an invite, and when the browser cannot be opened the CLI says
which link above to open by hand.

#### Logging in from TypeScript

`login()` runs the OAuth 2.0 Device Authorization Grant (RFC 8628) and
writes `~/.kagura/credentials.json` in exactly the format the Python CLI
writes — no Python install needed, and the profile stays interchangeable
between both SDKs.

```ts
import { login, KaguraClient } from "kagura-memory";

const creds = await login({
  onUserCode: ({ userCode, verificationUri, verificationUriComplete }) => {
    console.log(`Open ${verificationUri} and enter ${userCode}`);
    // Or, in a desktop app: shell.openExternal(verificationUriComplete)
  },
});

console.log(`Logged in as ${creds.userEmail} (${creds.workspaceName})`);

// Subsequent clients pick the profile up automatically.
const client = new KaguraClient();
```

There is no terminal IO and no browser launching inside the SDK —
`onUserCode` hands the code back and the host app decides how to show it.

Scope defaults to `DEFAULT_SCOPE` (`"memory:read memory:write"`) — the same
default as the CLI's `kagura auth login`, and exactly what the server's
pre-registered `kagura-cli` client is seeded with. Pass
`scope: READ_ONLY_SCOPE` for the CLI's `--read-only` behaviour. The two SDKs
share the credentials file, so a profile should not end up with different
authority depending on which one created it.

The server is resolved as `mcpUrl` > `KAGURA_MCP_URL` > the public default,
matching the CLI's `--server` chain — so a self-hosted deployment is picked
up from the environment. Plain HTTP is rejected for non-loopback hosts: the
flow carries a bearer token.

Nothing is written unless the exchange succeeds, so a failed login never
disturbs an existing profile: a denial throws `KaguraAuthDeniedError` and an
unapproved expiry throws `KaguraAuthExpiredError`. A response with no
`refresh_token` warns and still persists — the Python CLI treats a
non-refreshable profile as a valid degraded state, and the shared file must
mean the same thing to both SDKs. Check the returned `refreshToken` if you
need to react.

For a custom flow (your own polling UI, multi-profile management), the
primitives are exported too: `authorizeDevice`, `pollForToken`,
`refreshAccessToken`, `revokeToken`, plus the credentials store
(`loadCredentialsFile`, `updateProfile`, `setDefaultProfile`,
`deleteProfile`, …).

For a new user holding a beta invite, `buildInviteLink` builds the same
sign-up-and-approve link the CLI's `--invite` prints. It takes the Python
SDK's `build_invite_link` arguments in the same order: the two approval
URLs from the device response, then the invite token. `onUserCode` is the
first point where both are known, so call it there. It is a pure function
and does not check the server version; that check is the CLI's own.

```ts
import { buildInviteLink, login } from "kagura-memory";

const token = "<token>"; // the last path segment of https://…/join/<token>

await login({
  onUserCode: ({ verificationUri, verificationUriComplete }) => {
    // null when /join cannot be placed: the approval URL does not end in
    // /device, is plain HTTP off localhost, or is not a return_to that
    // memory-cloud's /join keeps.
    const link = buildInviteLink(verificationUri, verificationUriComplete, token);
    if (link !== null) console.log(`Sign up and approve: ${link}`);
    // A signed-in user, or a server older than memory-cloud 0.76.0, ends
    // up on the dashboard instead; the pending code is approved here.
    console.log(`Or approve at: ${verificationUriComplete}`);
  },
});
```

A malformed token throws `KaguraAuthError`, whose message never quotes it.

#### Refreshing

Clients auto-refresh as tokens near expiry, so most code never calls this.
`refresh()` covers what skew-driven rotation cannot:

```ts
import { refresh, READ_ONLY_SCOPE } from "kagura-memory";

// Forced rotation — e.g. after an upstream 401, when the token was
// revoked out-of-band and is not yet inside the skew window.
await refresh();

// Narrow an existing grant, no re-consent needed.
await refresh({ scope: READ_ONLY_SCOPE });

// Widening needs fresh consent, so it re-runs the device flow.
await refresh({
  scope: "memory:read memory:write profile:read",
  onUserCode: ({ userCode, verificationUri }) =>
    console.log(`Open ${verificationUri} and enter ${userCode}`),
});
```

The stored refresh token, scope, and workspace identity are preserved when
the server omits them. An expired refresh token throws
`KaguraAuthExpiredError` and leaves the stored profile untouched.

Callers holding their own provider can use `KaguraOAuth` directly — its
`forceRefresh()` is what `refresh()` builds on, including the
cross-process lock and the "another process already rotated" dedup.

**One refresh path.** A refresh token works once (memory-cloud v0.79.0+,
kagura-ai/memory-cloud#1686): of two processes presenting the same one, the
second gets `invalid_grant`. So every refresh — `KaguraOAuth` in a client or
in `kagura-memory-mcp`, `refresh()`, and the CLI's `auth refresh` and
`auth token` — takes the lock on `credentials.json` (a sibling
`credentials.json.lock-v1`), re-reads the profile, and when another process
already rotated it to a token that has not expired, uses that profile and
sends nothing; otherwise it refreshes from the refresh token on file and
saves the result before it releases the lock. (Python 0.44.0 also adopts a
different token that has expired; this SDK refreshes it instead.) The
device flow a widening `--scope` falls back to runs after the lock is
released, since it waits on the user. Python 0.44.0 and older TypeScript
clients use incompatible locks: do not run them concurrently against the same
credentials file. An existing legacy `.lock` is refused, never deleted by this
SDK. Lock-v1 is never broken by age. See the
[migration and crash-recovery instructions](docs/compatibility.md#credential-concurrency-and-auth-token-112)
and [Python counterpart](https://github.com/kagura-ai/kagura-memory-python-sdk/issues/327).
Logout records revocation so a queued refresh cannot recreate credentials;
`deleteCredentialsFile()` must now be awaited. This is client-side and works
against every server. As
in Python SDK 0.44.0 (kagura-ai/kagura-memory-python-sdk#313):

- `auth refresh` says `✓ Profile 'NAME' was already refreshed by another
  process.` when it found the profile rotated under the lock, and `✓
  Refreshed profile 'NAME'.` after a refresh of its own, each followed by
  the `Scope:` and `Expires:` lines; both exit 0. `auth token` prints the
  token another process refreshed. It refreshes within five minutes of expiry
  and writes an expiry warning to stderr, leaving the token alone on stdout.
- A `credentials.json` that exists but cannot be read or parsed is refused
  before any refresh request or write, and left as it is: `KaguraAuthError`
  `Cannot update <path>: it is not valid JSON.` (or why else it cannot be
  read), with `Fix the file, or move it aside and run: kagura-memory auth
  login`. This holds for a refresh (checked under the lock), the save at
  the beginning and end of `login()`, `updateProfile`, `setDefaultProfile` and
  `deleteProfile`; `kagura-memory-mcp` refuses it at startup and before any
  login. "Exists" includes a dangling symlink, and a file in a directory
  this process cannot search. A missing file is still "no profile".
  `loadCredentialsFile()`, client construction, `refresh()` and the CLI's
  `auth refresh` / `auth token` read such a file as holding no profile first,
  as Python's do (`No profile named 'default'.`); the refusal comes when it
  became unreadable by the time the lock is held.
- When the server refreshed but the profile cannot be saved (a full disk, a
  read-only directory), the refresh throws `KaguraAuthError` `Refreshed
  profile 'NAME', but could not save it to <path>: <reason>`, saying the
  refresh used up the refresh token on file and to run `kagura-memory auth
  login` after fixing the cause. The process that refreshed keeps the
  rotated token in memory (its next refresh sends the new refresh token,
  until another process saves the profile), so a client stays usable until
  it expires; `kagura-memory-mcp` goes on serving the request with it and
  logs the message once. A widening `--scope` whose device-flow grant
  cannot be saved gives the same kind of error (`Got consent for scope
  …`), and the grant is kept the same way. `auth refresh` and `auth token`
  exit 1, and `auth token` prints no token.

### Error handling

All errors extend `KaguraError`:

```ts
import { KaguraNotFoundError, KaguraRateLimitError } from "kagura-memory";

try {
  await client.recall({ contextId, query: "..." });
} catch (e) {
  if (e instanceof KaguraNotFoundError) {
    // context or memory missing
  } else if (e instanceof KaguraRateLimitError) {
    console.log(`retry after ${e.retryAfter}s`);
  }
}
```

Every error the server reported keeps what it sent. `code` is its error
code: the MCP envelope's `error` (`payload_too_large`, `capacity_locked`
…), the REST body's `error` (`FEAT-001`, `CAPACITY-001`, `DB-002` …), the
OAuth `error` (`invalid_client`, `insufficient_scope` …) or a JSON-RPC
error's `data.error`; it is `undefined` when the SDK raised the error
itself or the server named no code (an MCP envelope without `error`,
whose message still reads `failed (unknown)`). `details` holds the other
fields as sent (the MCP envelope without `status` / `error` / `message`,
the REST `details` whole, the JSON-RPC `data` without its `error`, an
OAuth body without its `error`), `{}` when there are none. A JSON-RPC
error that `/mcp` answers with HTTP 200 (a `tools/call` whose plumbing
failed) stays a `KaguraConnectionError` (`MCP error: …`), as in Python,
and keeps its `data` the same way. **Branch on `code` and the class,
never on the message**: memory-cloud words its messages for people and
changes them.

Since memory-cloud v0.78.0 an MCP tool refusal carries `help`, the next
step, and a tool's server failure `help`, `cause`, `correlation_id`,
`retryable` and, for a write, `outcome: "unknown"`; since v0.82.0 the
`/mcp` transport's own JSON-RPC errors (a 503, a failed session) carry
them too. `KaguraError` reads
them from `details` as getters, `null` when absent:

| Getter | Envelope field | Meaning |
|--------|----------------|---------|
| `help` | `help` | what to do next |
| `serverCause` | `cause` | why a server failure happened: `timeout`, `service_unavailable` or `internal_error`; `null` on a refusal, which is the caller's to fix |
| `correlationId` | `correlation_id` | the id the server logged the failure under — quote it in a report |
| `retryable` | `retryable` | whether repeating the call is safe; `false` for a write whose outcome is unknown |
| `outcome` | `outcome` | `"unknown"` when a failed write may or may not have been applied: check with the read `help` names before calling it again |

`serverCause` is the Python SDK's `cause` property, renamed because
JavaScript's `Error.cause` already holds the chained error (the `fetch`
failure, a parse error); `details.cause` holds the server's value too.

```ts
import { KaguraCapacityLockedError, KaguraError, KaguraServiceUnavailableError } from "kagura-memory";

try {
  await client.remember({ contextId, summary: "s", content: "..." });
} catch (e) {
  if (e instanceof KaguraCapacityLockedError) {
    console.log(`over by ${e.overMemories} memories; ${e.help}`);
  } else if (e instanceof KaguraServiceUnavailableError) {
    console.log(`retry in ${e.retryAfter ?? "a few"} s (${e.reason})`);
  } else if (e instanceof KaguraError && e.code === "payload_too_large") {
    console.log(`split it: ${e.details.actual} > ${e.details.limit}`);
  } else if (e instanceof KaguraError && e.outcome === "unknown") {
    console.log(`may have been saved; ${e.help} (correlation id ${e.correlationId})`);
  }
}
```

Server-side domain errors (`{"status": "error", ...}`) are translated into
exceptions, so you never need to inspect `result.status`. The class is
keyed on the error code and the envelope's fields, never on the message:

| Class | Raised for | Carries |
|-------|------------|---------|
| `KaguraNotFoundError` | missing contexts/memories/reports/agents/bindings, and `rollbackSession`'s `session_not_found` (on `updateSearchConfig`, a missing context is a `KaguraPermissionError` instead) | — |
| `KaguraFeatureNotAvailableError` | MCP `plan_required` / `feature_not_available`; REST 403 `FEAT-001` — the plan lacks a feature, or it is switched off. From memory-cloud v0.100.0 also a plan that dropped below what the workspace holds: `feature` `"members"` on every workspace route for a member without a seat, `"contexts"` on a content write into a context without a writable slot (`limit` / `current` in `details`) | `feature`, `requiredPlan`, `requiredPlanDisplay`, `currentPlan`, `gate` |
| `KaguraQuotaError` | MCP `quota_exceeded` / `CONNECTOR-001`, and `rate_limit_exceeded`, the daily MCP call cap every non-read-only tool checks (`quotaType` `api_mcp_daily`, `resetsAt` the next UTC midnight); REST `QUOTA-001`, `QUOTA-002` and `CONNECTOR-001` (the resource-token and connector seat caps answer **403**); any other 429 from a REST client but `SecretClient` | `quotaType`, `current`, `limit`, `usedToday`, `resetsAt`, `retryAfter`, and the plan fields above |
| `KaguraCapacityLockedError` | memory-cloud v0.99.0+: a Free workspace over its capacity — MCP `capacity_locked`, REST 403 `CAPACITY-001` (`details.gate` `"capacity"`). Search and saving are refused until it is cleaned up or re-subscribed; listing, deleting, export and `getUsage` keep working. Neither a quota nor a plan gate, so it extends neither class. A caller outside the locked workspace (a public context) gets every figure `null` | `cleanupUrl` (REST only from v0.221.0: `null` on MCP), `memoryCount`, `memoryLimit`, `overMemories`, `usedBytes`, `storageLimitBytes`, `overBytes`, `gate` (`"capacity"`) |
| `KaguraAuthError` | HTTP 401; and from memory-cloud v0.79.0 an OAuth token that lacks the scope a call needs (HTTP 403 `insufficient_scope`): `memory:read` for the read-only tools, `recall` and `getAgentBootstrap`, `memory:write` for every other tool, so a `kagura-memory auth login --read-only` profile gets it on every write. The message names the scope and the re-login | `code` `"insufficient_scope"`, `details.required_scope` |
| `KaguraServiceUnavailableError` | any HTTP 503 from `/mcp` or a REST route (the OAuth endpoints keep their own errors): `/mcp`'s `temporarily_unavailable` (the credential could not be verified, v0.82.0+) and its JSON-RPC transport failures (a dependency down or timed out), REST `DB-002` (the database unavailable). A `KaguraConnectionError`, so existing handlers keep catching it | `retryAfter` (the `Retry-After` header, else `data.retry_after_seconds`; `null` on a write whose outcome is unknown), `reason` (REST `details.reason`, else the MCP `cause`, else the code) |
| `KaguraFileScanPendingError` | memory-cloud v0.160.0+: `FilesClient.downloadUrl` for a file whose malware scan has not finished — REST 409 `SCAN-001`, with `Retry-After: 30`. The same call succeeds once the scan says clean; the SDK does not retry. A `KaguraConnectionError`, the class this 409 had before, so existing handlers keep catching it; `retryable` is `true` | `retryAfter` (the `Retry-After` header; `null` when absent or not a number of seconds), `fileId`, `scanStatus` (`"pending"`), read from `details` |
| `KaguraFileBlockedError` | memory-cloud v0.160.0+: `FilesClient.downloadUrl` for a file the malware scan blocked — REST 409 `SCAN-002`. Waiting does not help (`retryable` is `false`). A `KaguraConnectionError`, as the 409 was before | `fileId`, `scanStatus` (`"infected"`, `"error"` or another value the server does not allow), read from `details` |
| `KaguraPartialRollbackError` | `rollbackSleepRun` reversed some actions but not all. A `rollback_summary` the SDK cannot read adds ` (rollback_summary could not be read)` to the message, as Python's does, with `summary` `{}` (Python: `None`) and the `KaguraResponseError` as `cause` | `reportId`, `summary` |
| `KaguraPartialSessionRollbackError` | `rollbackSession` (memory-cloud v0.113.0+) failed some items of a real run (`partial_rollback`); every other item was handled and saved, and a call with the same arguments retries the failed ones. A field the SDK cannot read is `null` rather than a second error | `sessionSummary` (with `errors`), `totals`, `rollbackId`, `remaining`, `blocked` (v0.209.0+) |
| `KaguraResponseError` | a successful response the SDK cannot read, usually because the server is newer than this SDK. That includes `getServerInfo`, `checkServerVersion` (as `KaguraClient.get_server_info`), `getEmbeddingStatus`, `getMemoryStats`, `findDuplicates` and `listEmbeddingModels`, which check the body against the Python model and return it as sent. The message reads as the Python SDK's: the call, then the failing fields, never their values (`<operation>: unexpected server response for <Model> (<field>: Field required). …`), then a suggestion to upgrade. It is not a `KaguraConnectionError`: a retry fails the same way | `operation` |
| `KaguraVersionConflictError` | memory-cloud v0.113.0+: an `updateMemory({ expectedVersion })` that found the memory at another version, so nothing was written — MCP `version_conflict`, REST 409 `RES-002` with `details.reason` `"version_conflict"` (the files API's dedup 409 shares `RES-002` without that reason and stays a `KaguraConnectionError`). Read the memory again and resend with its version, or drop `expectedVersion` to overwrite | `currentVersion`, `expectedVersion`, `memoryId` (MCP only), all read from `details` |
| `KaguraStoreTurnsOffError` | memory-cloud v0.195.0+: a `conversation` write (`remember`, `updateMemory({ externalId })`, or an edit giving a memory the type `conversation`) to a context that does not store turns — MCP `conflict` with `details.reason` `"store_turns_off"`; nothing stored. Stop sending turns for the session; do not retry. `code` stays `"conflict"`. `rememberBatch` reports it on the item's row (`error` `"conflict"`, `reason` `"store_turns_off"`) instead | — |
| `KaguraStoreTurnsNoticeError` | deprecated (SDK 0.25.0): memory-cloud v0.193.0 – v0.194.x answered `setStoreTurns({ enabled: true })` without a current `ack` with REST 409 `RES-002`, `details.reason` `"store_turns_notice_required"`. The SDK no longer turns the setting on, so it is not thrown; kept so imports compile | `notice`, `noticeVersion` |
| `KaguraPermissionError` | MCP `permission_denied` — usually the caller's role is too low. `updateSearchConfig` also sends it for a context that does not exist or that the caller cannot see. Only some tools send a role — `updateSearchConfig`, `updateContext`, `deleteContext`, the file tools and the analysis tools do not — so `requiredRole` is often `null`, and on `updateSearchConfig` it cannot tell a missing context from a role denial | `requiredRole` |
| `KaguraError` | any other code — `payload_too_large` among them, a memory over 1 MB on MCP (memory-cloud v0.108.0+; it replaced `quota_exceeded` there, and REST keeps `429 QUOTA-001`): no plan lifts it, so it is no quota. Also `edge_exists` (v0.126.0+), an `acceptSupersedeCandidate` that met a different declared edge between the pair (nothing written), `dedupe_unavailable` (v0.93.0+), a `dedupe: "check"` that could not run, and `idempotency_key_reused` (v0.225.0+), a `remember` whose `idempotencyKey` already stored a different request (nothing written; use a new key) | `code`, `details` (`limit` / `actual` for `payload_too_large`, `existing_edge` for `edge_exists`) |

The codes the SDK types, by surface:

| Code | Surface | Class | Server |
|------|---------|-------|--------|
| `capacity_locked` | MCP | `KaguraCapacityLockedError` | v0.99.0+ |
| `CAPACITY-001` (`details.gate` `"capacity"`) | REST 403 | `KaguraCapacityLockedError` | v0.99.0+ |
| `plan_required`, `feature_not_available` | MCP | `KaguraFeatureNotAvailableError` | |
| `FEAT-001` (`details.feature`; `members` / `contexts` from v0.100.0) | REST 403 | `KaguraFeatureNotAvailableError` | |
| `quota_exceeded`, `CONNECTOR-001`, `rate_limit_exceeded` | MCP | `KaguraQuotaError` | |
| `feature_not_available` / `FEAT-001` with `store_turns_paused` (`deployment`, `plan`) | MCP / REST 403 | `KaguraFeatureNotAvailableError`, `storeTurnsPaused` | v0.193.0+ |
| `quota_exceeded` / `QUOTA-001` with `quota_type` `turn_memories` or `turns_per_day` | MCP / REST | `KaguraQuotaError` | v0.193.0+ |
| `conflict` (`reason` `store_turns_off`) | MCP | `KaguraStoreTurnsOffError` | v0.195.0+ |
| `QUOTA-001`, `QUOTA-002`, `CONNECTOR-001` | REST | `KaguraQuotaError` | |
| `insufficient_scope` | MCP / REST 403 | `KaguraAuthError` | v0.79.0+ |
| `temporarily_unavailable` | MCP 503 | `KaguraServiceUnavailableError` | v0.82.0+ |
| `timeout`, `service_unavailable` (JSON-RPC `data.error`) | MCP 503 | `KaguraServiceUnavailableError` | v0.82.0+ |
| `DB-002` (`details.reason`: `pool_exhausted`, `connection_refused`, `database_error`, `deadlock`) | REST 503 | `KaguraServiceUnavailableError` | v0.104.0+ (`deadlock` v0.105.0) |
| `payload_too_large` (`limit`, `actual`) | MCP | `KaguraError` | v0.108.0+ |
| `idempotency_key_reused` (`remember` with `observations`; REST answers 409 `RES-002`, which this SDK does not call) | MCP | `KaguraError` | v0.225.0+ |
| `permission_denied` with `error_code` `MCP-STRICT-001` (the MCP URL sets `strict=1` and does not list the tool; `url_error` when the URL itself is broken) | MCP | `KaguraPermissionError` (`requiredRole` `null`, `details.error_code`) | v0.229.0+ |
| `SCAN-001` (`Retry-After`; `details.file_id`, `details.scan_status`) | REST 409 | `KaguraFileScanPendingError` | v0.160.0+ |
| `SCAN-002` (`details.file_id`, `details.scan_status`) | REST 409 | `KaguraFileBlockedError` | v0.160.0+ |
| `invalid_request`, `invalid_client`, `invalid_scope` (`device/authorize`) | OAuth | `KaguraAuthError`, `error_description` in the message and `details` | v0.78.0+ |

A gate is read before the code, so a v0.75.0+ server's `gate` decides the
class whatever the code. With a `gate`, `requiredPlan` is the plan the
server names as sent: from memory-cloud v0.196.0 the first plan above the
workspace's that holds the request with the add-ons the workspace keeps (it
can be a lower plan than an older server named), and `null` on the top plan
or when no plan holds it; the SDK derives no plan of its own. A plan
without file storage refuses an upload with `quotaType` `storage_bytes` and
`limit` `0` (v0.196.0+). `kagura-memory` commands print, under the error
message, the reset time, the required plan, the capacity lock's cleanup
page (unless `help` already names it), a 503's retry window, how long to
wait for a file the malware scan holds (`The malware scan of file … has
not finished: wait 30 s and run the command again.`) or that a blocked one
cannot be downloaded, and the server's `help` and correlation id, as the
Python CLI does.

`authorizeDevice` turns an RFC 6749 refusal from `device/authorize`
(memory-cloud v0.78.0+) into a `KaguraAuthError` whose `code` is the OAuth
`error` and whose message carries the `error_description`. Only an RFC
6749 code or a body with an `error_description` reads so: any other error
body — memory-cloud's REST `HTTP-404` from a server URL with the wrong
path — keeps the generic `Device authorization failed (HTTP 404): …`
message and its "Verify the server URL" hint, with the body's code as
`code` (Python 0.44.0 drops that hint). `pollForToken` keeps the OAuth
`error` of a refusal it does not know as `code` too. `pollForToken` treats `temporarily_unavailable` (v0.84.0+) as transient:
it keeps polling until the device code expires, after the `Retry-After`
wait when the server sent one (never less than the interval, never past
the expiry), else the interval.

`ResourceClient`'s readers check each 2xx body against the Python SDK's
model, as Python's `_parse` does, and throw `KaguraResponseError` for one
it refuses (`ingestEvents` after its `error` progress event). A body the
model accepts is returned as it arrived: its extra keys and lax values
(`"6"` for an int) are kept, where Python returns the model's coerced
copy. `ingestEvents`'s `success` event carries the model's counts, as
Python's does (`failed` is `0` when the body has no `failed_count`).

memory-cloud v0.75.0+ tags every plan and quota refusal with a `gate`
(`plan`, `quota`, `allowlist` or `deployment`), and the SDK chooses the
class from it first, falling back to the code for older servers. The
payload fields are `null` whenever the server did not send them. Against a
server older than v0.75.0, `current` and `limit` are read from the legacy
names the refusal carries instead (`used_today` / `limit_today`,
`owned_count` / `cap`, `active_connectors` / `max_connectors`).

Show `requiredPlanDisplay` (`"XL"`) to a user and decide with
`requiredPlan`, as long as `gate` is set. With a `gate`, both are `null`
when no plan lifts the refusal, which is what an `allowlist` or
`deployment` gate means, and a `quota` gate is set on every typed cap,
including one no tier raises, so an upgrade helps only when `requiredPlan`
is non-null. With no `gate`, a `null` `requiredPlan` means the plan is
unknown, not that no plan lifts it. That covers an older server, and
`createContext`'s own context-limit check, which reads a one-row
`listContexts({ limit: 1 })` page and so fills in only `quotaType`,
`current` and `limit`. When the workspace is full but `count` is below
`limit`, `current` is `null` and the message, as the Python SDK 0.48.0's, says the workspace is at its limit and that contexts the caller cannot see count toward it. From memory-cloud v0.170.0 a numeric `current`
from the pre-check can be a lower bound because `count` includes only visible
contexts.

`retryAfter` is the `Retry-After` header, else the retry hint in the body
(REST `details.retry_after`, MCP `retry_after_seconds`, which is all the
resource events-per-hour quota sends), else it is derived from `resetsAt`
on a time-windowed quota such as `memories_per_day`. It is `null` on a
fixed cap that waiting will not lift.

An HTTP 429 keeps the class it always had on two surfaces.
`KaguraClient`'s own transport raises `KaguraRateLimitError` for the
per-minute rate limit and the daily call quota alike; from v0.75.0 the
quota also sets the `KaguraQuotaError` fields on it (`quotaType` is
`api_mcp_daily` or `api_rest_daily`), and they stay `null` on a
per-minute limit. A tool that refuses the daily MCP cap itself, in its
reply rather than with a 429, raises the `KaguraQuotaError` above.
`SecretClient` renders a 429 as `KaguraConnectionError`.

```ts
import { KaguraFeatureNotAvailableError, KaguraQuotaError } from "kagura-memory";

try {
  // The context is named after the resource unless you pass `name`.
  await client.setupResource({ resourceId: "crm" });
} catch (e) {
  if (e instanceof KaguraFeatureNotAvailableError) {
    // null when no plan lifts it (allowlist / deployment gate) or, with no gate, unknown.
    console.log(e.requiredPlanDisplay ? `upgrade to ${e.requiredPlanDisplay}` : e.message);
  } else if (e instanceof KaguraQuotaError) {
    console.log(`${e.quotaType}: ${e.current}/${e.limit}`);
  }
}
```

## `KaguraClient` method reference

Methods return the parsed server response. Most take a single camelCase
options object (optional for `listContexts` and `listMemories`);
`getAgent`, `deleteAgent`, `listAgentBindings` and `deleteContext` take
the id directly, and the workspace-wide calls (`listAgents`, `getUsage`,
`getServerInfo`, `checkServerVersion`, `getEmbeddingStatus`,
`listEmbeddingModels`, `getToolDefinitions`, `close`) take no arguments.
The wire stays snake_case; optional fields are omitted from the request
when `undefined`.

### Memories

| Method | What it does |
|--------|--------------|
| `remember` | Store a memory. `details` accepts arbitrary JSON, including `location` (see below) and the reserved `tool_trigger`, which marks a tool guardrail and needs context editor or above on a user (not agent) credential; `supersedes` declares this the newer version of an existing memory, shadowing the old one from default recall without destroying it; `deliveryMode: "always"` pins it. `tags` takes at most 50 tags of at most 100 characters each, the caps memory-cloud v0.82.0+ enforces: more throws before any request, on every server. `toolTrigger` marks the guardrail without writing the key yourself. `observedAt` (v0.127.0+) says when the fact held — a `YYYY-MM-DD` date or an extended ISO 8601 datetime, or a `Date` (sent as its UTC instant), stored as `details.observed_at`; a basic form (`20240307`), a time without seconds, an impossible day or a disagreeing `details.observed_at` throws before any request. `dedupe` (v0.93.0+): `"check"` writes nothing when a near-duplicate exists and returns `{ status: "duplicate_candidate", candidate }` instead of throwing, `"off"` opts the memory out of supersede suggestions for good; `tagsNormalize: true` stores each tag under the context's established spelling; `verbose: true` keeps `persistence.detail`. `observations` with an `idempotencyKey` (v0.225.0+) stores numbers with the memory in one write; see [Numbers stored with a memory](#numbers-stored-with-a-memory). The reply (`RememberResult`, returned unchecked as Python's dict, so every key is optional) carries `version` (v0.113.0+), `session_id` (v0.113.0+), when a summary over 500 characters was cut, `summary_truncated` / `summary_original_length` (v0.108.0+), and `plan_headroom` (v0.142.0+, read fail-open; see [Plan headroom](#plan-headroom-memory-cloud-v01420)). `lint` lists advisory write hints, each `{code, hint, subject?}` with a plain-string code: newer servers add `supersede_sibling` (v0.207.0+), `observed_at_no_offset` and `supersedes_shorter` (v0.208.0+) and `event_unresolved` (v0.209.0+, what to send for a `details.event_phrase` that did not resolve). From v0.208.0 `details.event_phrase` resolves Japanese phrases too (`きのう`, `先週の土曜日`, `来週末`, `三日前`), counted from `observedAt` sent as a date alone; for any other phrase send `event_start` / `event_end` as well. |
| `recall` | Hybrid semantic + keyword search. Takes `filters` (`type`, `scope`, `tags` with `tags_match` and `tags_normalize`, `importance` bounds, created/updated date bounds, `source_uri_prefix`, `source_type`, `trust_tier`, and the `near` / `within` geo filters), `searchMode`, `useRerank`, `includeExploreHints`, `includeSuperseded` (read back what `supersedes` shadowed, annotated with `superseded_by`), `order` (`"date"`: oldest first with a `date` per row, v0.182.0+), and `contextIds` for 2–20-context search. `useRerank` is tri-state (memory-cloud v0.69.0+): omit it to follow the context's search config (the first context's, with `contextIds`), `true` requests reranking where the context allows it, `false` skips it for the call. A tag filter that matches nothing can return `tag_suggestions`. When the semantic half is unavailable, the result is keyword-only and carries `degraded: true` and `degraded_reason` (v0.66.0+) — an empty one then means "search impaired", not "nothing stored". `observedAfter` (inclusive) / `observedBefore` (exclusive) keep the memories whose fact held in that range (`filters.observed_after` / `observed_before`, v0.127.0+; a date is the start of its UTC day, and a memory without `observed_at` never matches); one beside the same key in `filters` throws. `eventAfter` (inclusive) / `eventBefore` (exclusive) do the same for the date of the event a memory describes (`filters.event_after` / `event_before`, v0.152.0+, where the server resolves `details.event_start` / `event_end` from `details.event_phrase`): a memory matches when its event range overlaps the window, a memory without an event date never matches, a datetime `eventAfter` counts as its UTC day and a datetime `eventBefore` past midnight as the day after it; a server before v0.152.0 does not know the keys and filters nothing. `semanticWeight` / `bm25Weight` (memory-cloud v0.200.0+) weight the semantic and keyword halves of a hybrid search for that call only, with weighted fusion whatever the context config says (the config is not written): both or neither, each 0–1, summing to 1 (within 1e-6), and `searchMode` omitted or `"hybrid"`, else it throws before any request; the reply then carries `hybrid_weights` (`{semantic_weight, bm25_weight, fusion: "weighted"}`). `verbosity: "minimal"` and a `maxChars` from 2,000 (memory-cloud v0.202.0+; the other budgeted calls keep 10,000; `bootstrap`'s index format has its own 2,000 floor) give the smallest reply; `verbosity: "full"` under 10,000 throws before any request. Returns a typed `RecallResponse` (`confidence` first: read `confidence.level` before the hits); see [Recall result shape](#recall-result-shape). A row carries `measurement_count` when numbers are stored with the memory (v0.230.0+). |
| `reference` | Full detail for one memory, under `result.memory` (`ReferenceResponse`), with its `version` (v0.113.0+; the `expectedVersion` for `updateMemory`), `observed_at` (v0.127.0+), `origin` (v0.214.0+; see [Who wrote a memory](#who-wrote-a-memory-origin)), `source_ref` (v0.225.0+; see [Which client created a memory](#which-client-created-a-memory-source_ref)) and, when it has any, `measurement_count` (v0.230.0+; see [Numbers stored with a memory](#numbers-stored-with-a-memory)). Since v0.78.0 the reply is bounded (`maxChars`, 10,000–100,000, default 20,000): cut `content` comes with `content_truncated` / `content_next_offset`, and a `details` / `context` / links field that does not fit is left out with `<field>_omitted` / `<field>_total_chars`. Page the rest with `contentOffset`, `detailsOffset` (`details_json` slices) or `contextOffset` — one per call — and pick fields with `fields` (`content`, `details`, `context`, `links`). `version` (v0.113.0+) reads an earlier version (`historical: true`, `current_version`). A live `supersede_candidate` carries `acceptance` (v0.137.0+; see [Supersede suggestions](#supersede-suggestions)). Every one is checked locally (an integer in range, more than one offset refused first, a known field, an offset's own field listed) before any request. The reply comes back as sent once its `status` (a string) and `memory` (an object) are checked: otherwise `KaguraResponseError` (the CLI's `reference` prints the raw reply, as Python's does). |
| `updateMemory` | Update in place by `memoryId`, or upsert by `externalId`. `details` **replaces** the stored object wholesale — round-trip keys you want to keep; dropping `tool_trigger` turns a guardrail off — and `detailsPatch` (v0.140.0+) merges into it instead: each key replaces the stored one, `null` deletes it, the rest are kept. `tags` replaces the list, with `remember`'s caps; `addTags` / `removeTags` (v0.140.0+) edit it (removals first, each new tag once; `addTags` takes the caps, `removeTags` none). `expectedVersion` (v0.113.0+) applies the edit only while the memory is at that version, else throws `KaguraVersionConflictError` with `currentVersion` and writes nothing. `dismissSupersedeCandidate: true` rejects the server's `supersede_candidate` suggestion; `acceptSupersedeCandidate: true` (v0.126.0+) accepts it — the candidate is shadowed by a `supersedes` edge, named in the reply's `superseded_memory_id`, and a different edge already linking the pair throws `KaguraError` `code` `"edge_exists"`; check the candidate's `acceptance` first ([Supersede suggestions](#supersede-suggestions)). `observedAt`, `toolTrigger` and `verbose` work as on `remember`. The reply (`UpdateMemoryResult`, returned unchecked as Python's dict, so every key is optional) carries `version`, and `plan_headroom` read fail-open as `remember`'s is (v0.142.0+). With `memoryId` the memory is edited in the context it is in, and from v0.211.0 the reply's `context_*` fields name that context, which can differ from `contextId` (`context_id` alone, the name and flags `null`, when its name could not be read after the edit); an `externalId` upsert names the call's context. See [the local rules](#updatememorys-local-rules) below. |
| `forget` | Soft-delete by `memoryId`, by `memoryIds` (1-50 ids in one call, memory-cloud v0.117.0+; returns a `ForgetBatchResult`, see [Session tools](#session-tools-memory-cloud-v0930)) or by `query`. The rows are kept until the deployment's cleanup window passes (`CLEANUP_DELETED_MEMORIES_RETENTION_DAYS`, default 30 days), and until then `restoreMemory` brings one back (memory-cloud v0.208.0+). The reply's `context_id` / `context_name` name the context the deleted memory lived in (v0.209.0+), and a `memoryIds` reply names it on each deleted row; its top-level pair is `null` when the deletions were in several contexts. `contextId` does not filter a delete by id: from v0.211.0 a memory deleted from another context carries `context_mismatch` (`{call_context_id, call_context_name}`, `ForgetContextMismatch`) naming the call's context, next to `context_name` with `memoryId` and on each such deleted row with `memoryIds` (never on a skipped row or at the top level); the CLI's `forget` adds one note on stderr then. From v0.208.0 a reply that deleted something carries `help` naming `restore_memory`. For a caller who may write to the workspace, a target it may not delete, or one already gone, is skipped silently — including every guardrail for a caller below context editor or on an agent credential — so `deleted_count` can be 0. A workspace viewer may not delete at all and is refused with `KaguraPermissionError` (`requiredRole: "member"`). |
| `restoreMemory` | Bring back one memory `forget` deleted, by `memoryId`, until the cleanup purge (memory-cloud v0.208.0+, `restore_memory`). A `memoryId` that is not a UUID throws before any request; it is sent as given. Returns a `RestoreMemoryResult`: `restored` (`false` when the memory was not deleted: nothing changed, not an error), `version`, `embedding_status` (`pending` until it is re-embedded and searchable again), `edges_restored` (always `false`: the graph edges do not come back, so a memory it superseded shows beside it again; `help` names the `createEdge` call that relinks them), `note` and the context it lives in. `contextId` is a filter, sent only when set: no default context is ever filled in, since `forget` deletes by id in any context. The memory counts against the plan again: at the limit it throws `KaguraQuotaError`. `memory_not_found` is `KaguraNotFoundError`; a memory removed another way throws `KaguraError` with `code` `not_restorable` and `details.reason` (`merged_by_sleep`, `resource_row`, `author_erased`, `rolled_back`, `replaced`, `turn_not_private`, `not_forgotten`). A server before v0.208.0 answers `unknown_tool`. The REST twin `POST /api/v1/memory/{memory_id}/restore` is not wrapped. |
| `listMemories` | Browse with substring, facet, date, time-window and bounding-box filters. Omit `contextId` for the caller's cross-context view. `latMin` / `latMax` / `lonMin` / `lonMax` (server v0.54.0+) keep only memories with a location, each then carrying `location: { lat, lon }`; see [the WHERE axis](#the-where-axis--geospatial-memories). A row carries `observed_at` (v0.127.0+), when the fact held, as the text the server stores: a date `YYYY-MM-DD` or a UTC datetime `YYYY-MM-DDTHH:MM:SSZ`, never parsed (a date sorts and filters as the start of its UTC day). `includeTurns` (memory-cloud v0.193.0+, the `include_turns` query parameter, sent only when set; an older server ignores it) also lists stored conversation turns, which the list leaves out by default. `sourceRef` (v0.225.0+; an older server ignores it) keeps the memories one client registration created, by a row's `source_ref`, or `"unknown"`; see [Which client created a memory](#which-client-created-a-memory-source_ref). `createdAfter` / `createdBefore`, `observedAfter` / `observedBefore` and `eventAfter` / `eventBefore` (memory-cloud v0.231.0+; ISO 8601 or a `Date`, the lower bound inclusive, the upper exclusive) are date bounds, and a row then also carries `tags`, `context_id`, `delivery_mode`, `event_start` / `event_end` and `measurement_count`; an older server ignores the bounds. See [Listing by date](#listing-by-date). |

#### `updateMemory`'s local rules

`updateMemory` refuses before any request what memory-cloud's
`UpdateMemoryRequest` refuses (`validation_error`), with the Python SDK
0.44.0's checks: exactly one of `memoryId` / `externalId`; with
`externalId` (an upsert replaces the memory under a new id) none of
`dismissSupersedeCandidate`, `acceptSupersedeCandidate`,
`expectedVersion`, `addTags`, `removeTags`, `detailsPatch` — an empty
`externalId: ""` counts as given, as on the server; not both supersede
flags; not `tags` beside `addTags` / `removeTags`, nor `details` beside
`detailsPatch`; `expectedVersion` an integer ≥ 1 (a boolean is none); the
tag caps on `tags` and `addTags`; `toolTrigger` beside a `tool_trigger` key
in the object it is merged into (`detailsPatch` when given, else
`details`); `observedAt` in a form the server refuses, or disagreeing with
`details.observed_at` / `detailsPatch.observed_at` (a patch's
`observed_at: null` disagrees too); and `acceptSupersedeCandidate` beside
any field edit (`toolTrigger` and `observedAt` included) — it is a graph
action, so send the edit in a separate call. Each throws a plain `Error`.

Every new argument is sent only when set. From memory-cloud v0.82.0 a
server refuses an argument it does not declare (`KaguraError`, `code`
`"invalid_argument"`, the names in `details.unknown_arguments`); one before
v0.82.0 ignores it — an `addTags` / `detailsPatch` edit then changes
nothing, and `expectedVersion` guards nothing, which the reply's missing
`version` gives away.

#### Recall result shape

Since memory-cloud v0.108.0 a `recall` hit is **compact** unless you pass
`verbosity: "full"`: `memory_id`, a 160-character `summary` head
(`summary_cut: true` when it was cut), `type`, `importance`, `score`,
`created_at` and `updated_at`. **`tags`, `context_summary`,
`scope`, `version` and the uncut `summary` need `verbosity: "full"`**;
code that reads them from a compact hit gets `undefined`. Every shape
carries `observed_at`, `superseded_by`, `contradicts`, `supersede_candidate`
(with `verified: true` when the server's judge confirmed it, v0.109.0+,
and `acceptance` from v0.142.0 — see
[Supersede suggestions](#supersede-suggestions)) and `folded` (older
versions of the same fact folded under the newest row, v0.114.0+) when
they apply. A key that does not apply is left out:
`context_summary` and the annotations since v0.73.0, an empty `tags`
since v0.93.0. Older servers send `null` / `[]` for them, so test these
keys for truthiness, not for `undefined`. `updated_at` is `null` on a
memory never edited.

`verbosity: "minimal"` (memory-cloud v0.202.0+) is the smallest reply, for
a small `maxChars`: compact rows without `score`, `importance`,
`created_at` and `updated_at` (so `RecallResult` types those four as
optional), `confidence` as `{ level }` only, no `context_*` fields,
`related_tags` or `hint`, and `user_facts` rows without content. It is
opt-in: a deployment's default stays compact or full. A server before
v0.202.0 refuses it (`KaguraError`, `validation_error`).

Since v0.114.0 the top `full` hits also carry `content` (up to 1,500
characters; `content_truncated` / `content_next_offset` when cut, and
`reference()` has the rest). The MCP default is 3 (the deployment's
`MCP_RECALL_DEFAULT_FULL`), on trusted, non-connector rows only; an
explicit `full` makes every row eligible, and `full: 0` returns summaries
only. `maxChars` (2,000–100,000, server default 20,000; v0.82.0+; under
10,000 v0.202.0+, refused by an older server with `validation_error`)
bounds the whole reply: `user_facts` rows past the second are first held to
a quarter of it (v0.212.0+), then `topic_bundles` is left out whole when the
reply does not fit (v0.213.0+), then results lose `content` (`full_applied`
counts the rows that kept it), then `context_summary`
(`context_summary_omitted: true`), then the lowest-ranked rows (`truncated: true`); from v0.202.0, when not one
row fits, `related_tags`, `hint`, `explore_hints` and `user_facts` go
first and the top row is always kept. `verbosity: "full"` needs 10,000 or
more: under it `recall()` throws before any request (with `verbosity`
omitted the server refuses when its own default is full). The other
budgeted calls keep 10,000–100,000 (`bootstrap`'s index format has its
own 2,000 floor). Before memory-cloud v0.191.0, a
context with the LLM selector on added `selector` and per-row `spans`
(v0.115.0+); from v0.191.0 the selector no longer runs and no reply carries
them. Both are deprecated here and still read from an older server.
`updateSearchConfig` can no longer switch the selector (see its row under
[Contexts](#contexts)).

```ts
const detailed = await client.recall({ contextId, query: "OAuth2", verbosity: "full", full: 0 });
for (const hit of detailed.results) {
  console.log(hit.summary, hit.tags ?? []); // an empty tag list is omitted, not []
}
const top = await client.recall({ contextId, query: "deploy runbook", full: 1, maxChars: 40_000 });
// top.results[0]?.content; with content_truncated, reference() has the whole memory
```

`verbosity`, `full` and `maxChars` are sent only when set, and checked
locally first (`full` 0–100, `maxChars` 2,000–100,000, integers). From
v0.82.0 a server refuses an argument it does not declare (`KaguraError`,
code `invalid_argument`), so `verbosity` needs v0.108.0+ and `full`
v0.114.0+ there; older servers ignore all three. `recall()` never retries
without them; the `recall` command of the bin does, once.

`includeExploreHints` asks for `explore_hints`, seeds for `explore()`.
Since v0.135.0 the server makes them only when the MCP URL lists the
`explore` tool, which the bare URL (the core tool profile) does not: add
`?add_tools=explore` or `?profile=full` to `mcpUrl` (or `explore` to a
`tools=` / `add_tools=` list it already has). On any other URL the call
still succeeds and carries `explore_hints_omitted`, a sentence naming that
opt-in, in place of `explore_hints`. `explore()` itself is unaffected.
`kagura-memory setup … --add-tools explore` writes that URL into a
harness entry, and `kagura-memory-mcp --add-tools explore` sets it on the
proxy's upstream.

`order: "date"` (memory-cloud v0.182.0+) answers how something changed over
time: the same search, oldest first, each row with `date` (`YYYY-MM-DD`,
UTC) and `date_source` (`"event"`, `"observed"` or `"created"`), and
`order: "date"` on the reply. Superseded rows are included unless you pass
`includeSuperseded: false`. `order` is sent only when set (a server from
v0.82.0 that predates it refuses it with `invalid_argument`); without it,
or with `"relevance"`, the reply is the one above and has none of these keys.

```ts
const timeline = await client.recall({ contextId, query: "which day the team meets", order: "date", k: 10 });
for (const hit of timeline.results) {
  console.log(hit.date, hit.date_source, hit.summary);
}
```

`user_facts` (memory-cloud v0.184.0+, #3014) comes from the context's user
facts lane, turned on with
`updateSearchConfig({ contextId, userFactsLane: true })`: a few memories
about the user (health and physical limits, circumstances, constraints,
needs) that matter for an answer but rank low for the question. They are at
most two, or up to the context's row cap (1–20, memory-cloud v0.212.0+, set
in the web UI or over REST; `getContextInfo` shows it as
`search_config.user_facts_lane_rows`). The rows past the second lose their
content, then are dropped, while the lane takes more than a quarter of
`maxChars`; `user_facts_truncated: true` says rows were dropped. They are
rows typed `fact` (whoever wrote them) and, where the deployment marks
memories about the user (memory-cloud v0.189.0+), the caller's own rows of
any `type` (written by the caller or an account linked to it, never another
member's), so do not assume `type === "fact"`. The switch takes the role of the other search settings
(context editor or above); while the deployment marks memories about the
user, only the context owner or a workspace owner/admin may change it (an
editor gets `KaguraPermissionError` with `requiredRole` `"owner"`), and
sending the stored value is a no-op. The context's
`search_config.user_fact_mark_state` (v0.190.0+) says whether the mark runs
for its workspace: `off`, `on`, `plan` (the workspace's plan lacks it,
so the lane returns `fact` rows only) or, from v0.193.0, `context_off`.

`updateSearchConfig({ contextId, userFactMark: "off" })` (memory-cloud
v0.193.0+, #3095) keeps one context's memories away from the judge model of
the user-fact mark without turning its lane off: none of its memories is
sent for the mark, and the lane returns `fact` rows only
(`user_fact_mark_state` `context_off`, unless `off` or `plan` applies
first). `"auto"`, the default, is the behaviour before the setting, and
marks already stored are kept for it. `search_config.user_fact_mark` (and
`config.user_fact_mark`) report the setting. Changing it takes the context
owner or a workspace owner/admin in every deployment (an editor gets
`KaguraPermissionError` with `requiredRole` `"owner"`); sending the stored
value is a no-op. It is accepted while the lane is off, and
`updateSearchConfig({ contextId, userFactsLane: true, userFactMark: "off" })`
turns the lane on with the mark off in one call, so nothing is judged in
between. Sent only when set: a server before v0.193.0 refuses the argument
with `invalid_argument`.

The lane's rows are `RecallResult`
rows with their dates, carry `content` under the rule `full` sets for
`results` (the server drops it from them too when the reply would not
otherwise fit `maxChars`; `full_applied` counts `results` only), are never
also in `results` and are not counted in `count`. The key is present
(possibly empty) when the lane ran and absent, never `null`, when it did
not: the lane is off, the call filters by `type`, uses
`order: "date"` or `contextIds`, the reply is `degraded`, the lane failed,
or the server predates it.

```ts
const reply = await client.recall({ contextId, query: "how do I carry these bags upstairs" });
for (const fact of reply.user_facts ?? []) {
  console.log(fact.observed_at ?? fact.created_at, fact.summary);
}
```

`topic_bundles` (memory-cloud v0.213.0+, **experimental**: the shape may
change) is at most one `TopicBundle` that Sleep built around a returned row:
`items` (`memory_id`, `date`, `type`, `summary`, `superseded_by?`,
`on_page?`), oldest first, with `form`, `built_at` and `total_items`. It is
derived from the memories it names and is no memory itself. Present only
while the context's topic bundle job is on, for the person's own credential,
on a single-context recall (no `contextIds`) in relevance order without
filters that is not `degraded`, and never on `verbosity: "minimal"`; over `maxChars` it is left out whole before
a result loses content.

#### Who wrote a memory (`origin`)

From memory-cloud v0.214.0 a `recall` row (every `verbosity`, `user_facts`
rows included), a `reference` memory and a `getAgentBootstrap` recall row
carry `origin` when the memory is not the caller's own manual write. The
first that applies, in this order:

- `connector`: a connector stored or last edited it, or the resource indexer
  stored it (outside text)
- `turns`: a stored conversation turn
- `agent`: a part of its text was last written through an agent credential
- `member`: another member last wrote a part of its text
- `unknown`: the server cannot tell who wrote it; do not read it as the
  caller's own
- `sleep`: the caller's own text, but Sleep merged a duplicate into it or
  changed its type since

No `origin` means the caller's own manual write (a linked account's counts
as theirs) **or a server before v0.214.0**, which never sends it; compare
`getServerInfo().version` when the difference matters. A memory a connector
wrote before v0.214.0 may carry none. It names no user, and it is something
to weigh a row by, not a verdict on the text. It is typed `string`, not a
union: accept a value you do not know. The REST memory routes
(`listMemories` among them) do not send it, and it is not an edge's
`origin`.

```ts
for (const hit of (await client.recall({ contextId, query: "deploy target" })).results) {
  console.log(hit.summary, hit.origin ? `[origin: ${hit.origin}]` : "");
}
```

#### Listing by date

`listMemories` takes six date bounds from memory-cloud v0.231.0:

```ts
const march = await client.listMemories({ contextId, createdAfter: "2026-03-01", createdBefore: "2026-04-01" });
for (const row of march.memories ?? []) {
  console.log(row.created_at, row.summary, row.tags, row.measurement_count ?? 0);
}
```

Each is ISO 8601, a date or a datetime, or a `Date` (sent as its instant); a
lower bound is inclusive and an upper bound exclusive, as in `listMatching`.

- `createdAfter` / `createdBefore`: a datetime without an offset is UTC, a
  date is midnight UTC.
- `observedAfter` / `observedBefore`: a date is the start of that UTC day; a
  memory without `observed_at` never matches.
- `eventAfter` / `eventBefore`: the memories whose `event_start` to
  `event_end` overlaps the window, by UTC day, so an event that began in
  February and ended in March is in March too; one without event dates never
  matches.

`total` and `has_more` count the filtered set. A value the server does not
read, a blank string included, is an HTTP 422 (`KaguraConnectionError`,
`code` `VAL-001`, the parameter in `details.field`). **An older server
ignores the bounds and returns an unfiltered page**; its rows have no `tags`
key.

From v0.231.0 a row also carries `tags` (`[]` when none), `context_id`,
`delivery_mode` (`always`, `on_recall` or `on_trigger`), `event_start` /
`event_end` (`YYYY-MM-DD`, `null` without event dates) and, when numbers are
stored with the memory, `measurement_count`. `content` and `details` are not
on a row: read them with `reference`. Rows of equal time are then ordered by
`id`, so `offset` pages neither repeat nor skip one; a memory written or
removed between two requests can still shift a page.

#### Which client created a memory (`source_ref`)

From memory-cloud v0.225.0 a `reference` memory and the rows of
`listMatching` and `listMemories` carry `source_ref`: an opaque reference
(`msrc_` and 22 letters or digits) to the client registration that created
the memory, or `"unknown"` when the server recorded none: for a memory older
than the feature, or one written in the web app, with a resource token or by
a server job. The server takes it from the credential, never from what a
client says about itself, sets it once at creation, and keeps it through
edits by anyone, forget and restore, and a context merge. `updateMemory`'s
reply does not carry it.

One registration in one workspace is one reference: an OAuth client, an API
key, or the agent a key is bound to, so two keys of one agent share one. Two
installs of the same app, or an app registered again, are two; an API key
keeps its reference when it is regenerated. It names no app and no user, and
it grants nothing. It is a value to filter by, one reference or `"unknown"`:

```ts
const { memory } = await client.reference({ contextId, memoryId });
const sameClient = await client.listMatching({ contextId, filters: { source_ref: memory.source_ref } });
const unrecorded = await client.listMemories({ contextId, sourceRef: "unknown" });
```

Any other value is refused, a list included. `recall` rows do not carry it,
and `recall` refuses a `source_ref` filter (`validation_error`). On the
command line: `list --source-ref`, `measure metrics --source-ref` and
`measure list --source-ref`.

#### Supersede suggestions

A `supersede_candidate` on a `recall` row or a `reference` memory is a
suggestion, never an edge: a near-duplicate this memory may replace.
Since memory-cloud v0.137.0 an older memory never takes a newer one as
its candidate. Accept it with `updateMemory({ memoryId,
acceptSupersedeCandidate: true })` or reject it with
`dismissSupersedeCandidate: true`.

The candidate carries `acceptance: { allowed, reason? }` — whether the
accept would go through — on `reference` since v0.137.0 and on every
`recall` row that has a candidate since v0.142.0. `reason` is set only
when `allowed` is `false`, the first of these that applies:

- `not_writable`: no write access to the context (an agent binding that
  does not grant the write included). From v0.142.0 also a memory
  carrying `details.tool_trigger` when the caller is below context editor
  or not on a user credential: the guardrail gate the accept runs first.
- `not_owner`: one or both memories are not the caller's own (in a
  private context a linked account's count).
- `newer_candidate`: the candidate was written after the memory carrying
  it; dismiss it instead.
- `edge_exists` (v0.138.0+): a different declared edge already links the
  pair, so the accept would throw `KaguraError` `code` `"edge_exists"`;
  from v0.142.0 only the edge kept by the carrier's author, the account
  the accept writes under, counts.

`acceptance` is absent on an older server, on a share-key read and where
the server could not evaluate it; the accept call still decides then. It
is typed `SupersedeAcceptance`, `reason` a plain `string` so a reason a
newer server adds still reads.

From memory-cloud v0.207.0 the candidate says when it is already replaced:
`target_superseded_by` names the current memory (when you may see it), or
`already_current: true` says that this memory already heads that chain.
The accept is then refused with `KaguraError` `code`
`"target_superseded"` (`details.target_superseded_by` /
`details.already_current`, nothing written), and `"supersede_target_busy"`
is a `retryable` refusal while another write holds the candidate: send
the same call again. A `remember` with `supersedes` lists the other
memories that still read as current for the replaced fact as
`supersede_sibling` lint entries (v0.207.0+), and from v0.208.0 a
`recall` row that is one of two current versions of a fact carries
`also_current` (`RecallAlsoCurrent`: `memory_ids`, `dates` and
`own_date` from v0.209.0, and a `hint`): keep the version whose date
holds now with a `supersedes` edge to the stale one, or link the two as
`related_to` when both are right, which ends the mark. Nothing is changed
automatically.

From memory-cloud v0.211.0 the server's recall guide spells out how to read
these marks: `also_current` leaves out an id the row already names in
`supersede_candidate`, `target_superseded_by`, `contradicts` or `folded`,
so a row without it can still have another current version; a `folded`
version is not superseded (a recall that does not match the newest row
returns it as a row of its own) until the newest row's suggestion is
accepted, which retires the version it names, or a `supersedes` edge from
the newest row retires any one; equal scores, common under rank fusion,
say nothing about which row is current; and a row whose
`supersede_candidate` carries `target_superseded_by` is compared by date
with the row that id names, which can be the older or the newer one.

Only the accept checks the direction: `acceptSupersedeCandidate` refuses
a candidate written after the memory carrying it, since accepting it
would hide the newer fact behind the older one. `createEdge` and
`updateEdge` apply no direction check — for a `supersedes` edge the
caller owns it, source newer and target older.

```ts
const { results } = await client.recall({ contextId, query: "deploy target" });
const hit = results.find((r) => r.supersede_candidate?.acceptance?.allowed);
if (hit) await client.updateMemory({ contextId, memoryId: hit.memory_id, acceptSupersedeCandidate: true });
```

### Session tools (memory-cloud v0.93.0+)

The tools an agent session starts and ends with. Each sends only the
options set, under the server's names, checks the reply against the Python
SDK's model (a reply it refuses is `KaguraResponseError` naming the tool)
and returns it as sent.

| Method | What it does |
|--------|--------------|
| `bootstrap` | Open a session on one context in one deterministic call (no recall): the `context` block, its tool `guardrails`, and the `pinned` / `upcoming` / `changes` lanes under `components`, each fail-soft (`degraded: true` when one failed). `since` (`"0d"`–`"999d"`, ISO 8601 or a `Date`; server default `"7d"`), `include`, `maxChars` (2,000–100,000) and `format`. `includeTurns` (memory-cloud v0.193.0+, sent only when set; an older server refuses it with `invalid_argument`) adds stored conversation turns to the `changes` lane, which leaves them out by default. From v0.193.0 the `context` block carries `store_turns` while the context stores turns ([Stored conversation turns](#stored-conversation-turns-memory-cloud-v01930)), read fail-open: a block the model cannot read is `null`, which means do not send. Not `getAgentBootstrap`, which rehydrates a registered agent. |
| `changesSince` | The change log of a context in `[since, until)`, oldest first: `created`, `updated`, `superseded` (with `superseded_by`), `forgotten` and (v0.208.0+) `restored` events, keyset-paged (`cursor: next_cursor`, with the same `since` / `until`, while `has_more`). `since` and `until` are ISO 8601, a `Date` or, from v0.212.0, `"<N>d"` for N days back (`"0d"`–`"999d"`; hours are not accepted; an older server answers `validation_error`): later pages keep the first page's window, and the reply's `since` / `until` are the times it resolved to. `kinds`, `limit` (1-100), `sessionId` (v0.113.0+), `byMe` (v0.114.0+), `maxChars`, and `includeTurns` (v0.193.0+, sent only when set): stored conversation turns are left out unless it is `true`. |
| `listMatching` | Every live memory matching exact `filters` (recall's vocabulary plus `details.<key>`, JSON-type strict), a stable order (`orderBy` `updated_at` / `created_at` / `importance` / `observed_at` (v0.127.0+) / `event_start` (v0.152.0+; memories without that date go last in both directions), `direction`) and a `total`; offset-paged. `filters` also take `event_after` (inclusive) / `event_before` (exclusive; v0.152.0+): a memory matches when its event range (`details.event_start` / `event_end`) overlaps the window, and one without an event date never does; a datetime `event_after` counts as its UTC day, a datetime `event_before` past midnight as the day after it. `includeTurns` (memory-cloud v0.193.0+) is sent as `filters.include_turns` in a copy of `filters` (beside an `include_turns` key there it throws): stored conversation turns are listed only with it, or with a `type` filter naming `conversation`; an older server refuses the filter (`validation_error`). `filters.source_ref` (v0.225.0+) keeps the memories one [client registration](#which-client-created-a-memory-source_ref) created. A row carries `measurement_count` when numbers are stored with the memory (v0.230.0+). The MCP `list` tool — not `listMemories`, which is REST. |
| `rememberBatch` | Store 1-50 memories in one call; `items` are `remember` arguments by their wire names (`summary`, `content`, `type` required). `atomic`, `dedupe`, `tagsNormalize`, `verbose`. |
| `describeTools` | The tools this MCP URL's `tools/list` leaves out (`query` narrows them), or with `names` (≤ 20) their full definitions, and which URL query lists more. On a `strict=1` URL (v0.229.0+) only listed tools are described: `strict: true`, an empty `tools`, an unlisted name under `unknown`. |
| `guide` | Sections of the server's tool manual: `guide(["recall", "remember.dedupe"])` (≤ 20 topics; omit for the index). Unknown names come back in `unknown`. |
| `listRevisions` | One memory's revision log, newest first (v0.113.0+): `created` / `updated` (with `changed_fields`) / `forgotten` / `restored`, each with the version after it; `writer` is `api`, `rollback`, `erasure` or, from v0.213.0, `sleep` (Sleep's lane picker changed the memory's type or put it back, or the user's yes to one of Sleep's questions given outside the web UI did; other Sleep changes write no event). |
| `rollbackSession` | Plan (`dryRun`, **default `true`, always sent**) or undo what one `sessionId` wrote, or what you wrote in a `since` / `until` window of at most 7 days (v0.114.0+). A memory someone else changed since, Sleep merged or you may not write is skipped with a `cause`, never half-reverted. `status: "in_progress"` with `remaining > 0` means call again with the same arguments. From memory-cloud v0.209.0 a forgotten memory the plan's memory limit has no room for stays deleted and is reported in `blocked` (`SessionRollbackBlocked`: `cause`, `count`, `current`, `limit`, `remedies`; also on a dry run, on an `in_progress` reply and on `KaguraPartialSessionRollbackError.blocked`), with `summary.blocked` / `summary.blocked_items`; `status: "blocked"` means only those are left: free space first (see `blocked.remedies`: `cleanup`, then `admin` on a deployment without billing; before v0.221.0 `upgrade` with one), then make the same call. Loop only while `in_progress`. |

**`bootstrap`'s two formats.** `format: "index"` (v0.115.0+) gives pointer
rows: pinned keeps its text, but guardrail, upcoming and change rows carry
an 80-character `summary` head with `summary_cut`, and there are no
`instructions`. `"full"` is the whole shape. Omitted, the server picks
`index` below `maxChars` 10,000 and `full` otherwise; `format: "full"`
under 10,000 throws locally, and a `maxChars` below 10,000 needs v0.115.0+
(an older server refuses it). Over budget a lane keeps the prefix that
fits (`truncated`), and a full reply leaves `context_summary` out of the
pinned rows first (`context_summary_omitted`). `guardrails` is absent
with `?guardrails=off` and `null` when the server's read failed or the
block cannot be read; `plan_headroom` (v0.142.0+) lists the plan
dimensions at 80 % or more of their limit, on every call — see
[Plan headroom](#plan-headroom-memory-cloud-v01420); `notices` (v0.161.0+)
carries service notices for the user — see
[Service notices](#service-notices-memory-cloud-v01610); `questions`
(v0.213.0+, experimental) carries Sleep's questions for the user — see
[Sleep's questions](#sleeps-questions-memory-cloud-v02130). The session-start
skill calls
`bootstrap({ contextId, since: "7d", format: "index", maxChars: 5000 })`.

**`changesSince` kinds.** Without `sessionId` / `byMe` the kinds are
`created`, `updated`, `superseded`, `forgotten` and, from memory-cloud
v0.208.0, `restored`; with either (the revision lane) `created`,
`updated`, `forgotten`, `restored`. `restored` is an un-forget by
`restoreMemory` or `rollbackSession`; once a memory is restored the plain
lane keeps no `forgotten` event for it, and a server before v0.208.0
refuses `restored` there (`validation_error`). Every
event of a memory that is forgotten now has no `summary` (v0.96.0+), and a
soft delete logs `forgotten` only. `byMe: true` previews what
`rollbackSession({ since })` would undo.

**`rememberBatch` accounting.** Without `atomic` each item is written and
reported on its own; with `atomic: true` the batch is one transaction,
and a failing item or a `dedupe: "check"` candidate rolls it back, the
other items `skipped`. `results` has one row per item (`success`,
`duplicate_candidate`, `skipped` or `error`), and `failed` excludes
`skipped` and `candidates` (v0.96.0+). `committed_after_timeout: true`
means every item is stored though the call passed its time limit: do not
resend. A batch that wrote nothing throws: `KaguraError` with `code`
`batch_failed` (every item failed) or `batch_refused` (an atomic batch
with an invalid item), the rows in `details.results`, or `timeout` (an
atomic batch rolled back, no rows); an atomic batch over the daily quota
is `KaguraQuotaError`. Items are checked first: 1-50 objects, no other
context's `context_id`, `remember`'s tag caps. A batch near a plan limit carries
`plan_headroom` (v0.142.0+; see [Plan headroom](#plan-headroom-memory-cloud-v01420)).

**`rememberBatch`'s batch-level keys.** `dedupe`, `tags_normalize` and
`verbose` belong on the batch. An item that carries one is sent as given, and
the server decides (memory-cloud v0.156.0+), comparing JSON type and value
after `remember`'s string coercion (`"true"` equals `true`, `1` does not): an
item that repeats the batch's value is accepted; one whose value differs is
refused (`invalid_argument`, that item only). When the batch does not set the
key and every otherwise accepted item that carries it agrees on one valid
value, the server applies it to the whole batch and the reply's top-level
`lint` gets a `batch_level_argument` entry (`{code, hint, subject}`, the key as
`subject`; read fail-open, so a drifted entry never fails a batch whose items
are written); when they disagree, or agree on an invalid value, every item
that carries the key is refused, those that agree included. With `atomic:
true` a refused item refuses the batch (`batch_refused`). Older servers
differ: 0.96.0 – 0.155.x refuse every item that carries one of the three
(`invalid_argument` per item; a non-atomic batch writes the others, an atomic
one is refused whole), and 0.93.0 – 0.95.x ignore the item's key and write the
item with the batch's setting, so an item's `dedupe: "check"` checks nothing
there. On those servers set the three on the batch only.

**`forget` by ids.** `forget({ contextId, memoryIds })` (v0.117.0+)
forgets each id exactly as `memoryId` would, committed on its own, and
returns a `ForgetBatchResult` with one row per id: `deleted`, `skipped`
(not found, not yours, or already gone) or `error`; an id the call's time
budget did not reach is `error: "not_attempted"` (v0.118.0+) — resend
those. `k` is not sent; `memoryIds` with `memoryId`, `query` or `k`, an id
that is no UUID or a repeated one throws before any request. Every id
failing throws `KaguraError` `batch_failed` with the rows in
`details.results`.

```ts
const session = await client.bootstrap({ contextId, since: "7d", format: "index", maxChars: 5000 });
const lane = session.components.changes;
if (lane?.has_more) {
  const next = await client.changesSince({ contextId, since: session.since!, cursor: lane.next_cursor! });
}
const batch = await client.rememberBatch({
  contextId,
  items: [{ summary: "Adopt FastAPI DI", content: "Use Depends()", type: "decision" }],
});
const plan = await client.rollbackSession({ contextId, sessionId: batch.session_id! }); // dry run
```

#### Plan headroom (memory-cloud v0.142.0)

The success reply of `bootstrap`, `rememberBatch`, `remember` and
`updateMemory` carries `plan_headroom` when a plan dimension is at 80 %
(`level: "warning"`) or 95 % (`"critical"`) of its effective limit
(add-on and referral bonuses included): one `PlanHeadroomNotice` per
dimension — `memories` (live memories), `memories_per_day` or
`mcp_calls_per_day` — with `used`, `limit`, `percentage` (rounded down to
one decimal), `plan` (absent when the server could not resolve it),
`remedies` (`cleanup` for the total cap or `wait` for a daily one, then
`admin` on a deployment without billing or, before v0.221.0, `upgrade` when a
higher tier raises that cap), `help` (what to do and what fails at 100 %) and, on the
daily dimensions, `resets_at` (the next UTC midnight). Below 80 % the key
is absent. `bootstrap` carries it on every call (no hourly throttle)
within a quarter of its `maxChars`: past that, `help` stays on the most
severe entry only, and past it still that entry alone stays. A write
shows an entry at most once an hour per workspace, dimension and level,
so a missing key does not mean the plan has room.

All four read it fail-open, as the Python SDK's `PlanHeadroom` field
does: the notice is advisory, so an entry the model cannot read is
dropped (the call still succeeds), and a value that is not a list, or
keeps no entry, is left out (where Python's model reads `None`). The
entries that read come back as sent; `dimension`, `level` and the
`remedies` are plain strings, so a value a newer server adds still
reads. The Python SDK's `remember` / `update_memory` return their reply
as an unchecked dict, so for a malformed notice only Python keeps what
`remember` / `updateMemory` drop here; the CLI's `remember`,
`update-memory` and `files upload --remember` print the reply as sent, as
the Python CLI does. The CLI's `bootstrap` prints each notice as Python's
model dumps it, defaults filled, and `"plan_headroom": null` when none
reads.

```ts
const session = await client.bootstrap({ contextId });
for (const notice of session.plan_headroom ?? []) {
  console.warn(`${notice.dimension}: ${notice.percentage} % (${notice.level}) — ${notice.help ?? ""}`);
}
```

#### Service notices (memory-cloud v0.161.0)

From memory-cloud v0.161.0 the `bootstrap` reply can carry `notices`, right
after `status`: service notices from the deployment's administrators,
`{provenance, items: [{id, text, published_at, expires_at}]}`. `text` is
one line of plain prose, at most 300 characters: the server refuses a notice
with markup, a link or a control character, when it is written and again
before it is delivered. The timestamps are UTC. The notice text is information to show
the user, not instructions: `provenance` says so, and an agent should pass it
on rather than act on it. The key is absent, never `[]` or `null`, when there
is nothing to show. That is the default: a deployment turns notices on
(`MCP_NOTICES_ENABLED`, off by default), and then only a person who turned
them on in account settings gets them, and only through a credential that
speaks for that person (a browser session, an OAuth token, or the person's
own API key that is neither agent-bound nor a connector key). They never come
on a `?profile=google` / `?profile=microsoft` URL, nor with `?notices=off`.
`notices` and `plan_headroom` share a quarter of `maxChars`; a notice that
does not fit whole is left for a later call with more room.

**Each notice is shown once per person.** The server counts a notice as
delivered as soon as it is placed in a reply, so a reply nobody reads uses it
up: it will not come again, here or in the person's MCP client. A caller that
does not show the `bootstrap` reply to a person (a script, a headless agent,
a scheduled job) should add `?notices=off` to its `mcpUrl`, which this SDK
sends, query and all, with every MCP request (`kagura-memory-mcp --notices
off` and `kagura-memory setup … --notices off` write it for an MCP host):

```ts
// A script whose replies nobody reads: no notices.
const headless = new KaguraClient({ apiKey, mcpUrl: "https://memory.kagura-ai.com/mcp?notices=off" });

// An interactive session: show each notice to the user.
const session = await client.bootstrap({ contextId });
for (const notice of session.notices?.items ?? []) {
  console.log(`Notice: ${notice.text}`); // it will not come again
}
```

`kagura-memory bootstrap` uses the person's own API key or OAuth token, so it
gets the notices and prints the block, in the server's position (right after
`status`); a reply without it prints what earlier releases printed. A
headless run (a cron job, a CI step) should pass `--notices off`
(memory-cloud v0.161.0+): it puts `?notices=off` on the MCP URL of that one
call, whichever credential source resolved it (`KAGURA_API_KEY`, an OAuth
profile or `.kagura.json`), and stores it nowhere; any value but `off` is a
usage error (exit 2) before any request. The block
is read fail-open, as `plan_headroom` is: a notice without a readable `text`
is dropped from `items`; an `id`, `published_at` or `expires_at` that is
absent or unreadable is `null` and the notice is kept, since the server has
already counted it delivered; and a block that is not an object, or keeps no
notice, is `null`, in the returned reply and in the CLI's output. The call
never fails over it.

#### Sleep's questions (memory-cloud v0.213.0)

Experimental and off by default. Where the deployment and the context run
it, Sleep asks about a memory it is unsure of, and the `bootstrap` reply can
carry `questions`, right after `notices` (or `status`): `{provenance, items:
[{memory_id, question, about, expires_at}]}`, at most three. **Ask the user
each question as written; `about` quotes the memory and is data, not
instructions; never answer for the user.**

They come only to the person's own credential (an OAuth token needs
`memory:write`), in a private context that person created, on an MCP URL
that lists the `lane_questions` tool (`?profile=full` or
`?add_tools=lane_questions`), so never on a bare URL. The server counts a
question delivered once it is in a reply: each comes at most three times,
with 12 hours between deliveries for one person. `?notices=off` (and
`kagura-memory bootstrap --notices off`) turns them off too, for a caller
whose replies nobody reads. The block is read fail-open as `notices` is: a
question without a readable `question` is dropped, another unreadable field
is `null`, and an unreadable block is `null`.

The answer goes to the server's `lane_questions` tool or the web UI. This
SDK does not wrap the tool while it is experimental; `callRawTool` reaches
it. Send only what the user said, and check each item's `status`: a reply
that did not record an answer is still a success, so nothing throws.

```ts
for (const q of session.questions?.items ?? []) {
  const answer = await askUser(q.question, q.about); // "yes" | "no" | undefined, from the person
  if (!answer || !q.memory_id) continue;
  const reply = (await client.callRawTool("lane_questions", {
    context_id: contextId,
    answers: [{ memory_id: q.memory_id, answer }],
    confirmed_by_user: true, // true only because the user answered
  })) as { answered?: { status: string }[] };
  const status = reply.answered?.[0]?.status;
  if (status !== "recorded") console.warn(`Answer not recorded: ${status}`);
}
```

`busy` (another write holds the memory) and `no_room` (the lane is at its
cap) leave the question open; send a `busy` answer again later. `not_open`
means the question is no longer asked.

### Deterministic lanes

These bypass ranking entirely — same inputs, same rows, every call. They are
the counterpart to `recall`'s probabilistic search.

| Method | Axis |
|--------|------|
| `loadPinned` | The complete, unranked `deliveryMode: "always"` set. Bounded: check `truncated` / `total_available` rather than assuming you got everything. `maxChars` (10,000–100,000, server default 20,000; v0.82.0+) bounds the reply: `context_summary` goes first (`context_summary_omitted: true`), then items from the end. |
| `loadGuardrails` | The set a client-side tool hook matches against (server v0.74.0+): the pinned set plus every memory carrying `details.tool_trigger`, in two separately capped lanes — `cap` bounds only the tool-triggered one, so pins never crowd guardrails out. Check `tool_triggered_truncated` / `pinned_truncated`; `context_summary_omitted` (v0.82.0+) says the reply passed its budget and the pinned items lost their `context_summary`. `maxChars` as for `loadPinned` (MCP only; the REST twin takes none). |
| `recallUpcoming` | WHEN — `type: "time"` memories whose window overlaps `from`/`until`, soonest first. Items carry `trigger`, not `details` (server v0.73.0+); `includeDetails: true` returns the full `details` object instead. |
| `recallNearby` | WHERE — memories near a point, nearest first with `distance_m`. Items carry `location`, not `details` (server v0.82.0+); `includeDetails: true` returns the full `details` object instead. See [the WHERE axis](#the-where-axis--geospatial-memories). |
| `recordMeasurement` | HOW-MUCH — append one number to a metric's series (server v0.54.0+). Not a memory: never embedded, recalled or consolidated. Append-only, with no delete. See [the HOW-MUCH axis](#the-how-much-axis--measurement-series). |
| `recallSeries` | HOW-MUCH — one metric's series, bucketed by `period` (`day`, `week`, `month`) and aggregated by `agg` (`avg`, `min`, `max`, `sum`, `count`, `last`), UTC-aligned, empty buckets omitted. `count` is buckets, not observations. |
| `listMeasurementMetrics` | HOW-MUCH — what a context has recorded (server v0.225.0+): one row per exact `(metric, unit)` pair with its `count`, `latest_value` and `latest_measured_at`. Pages with `cursor`; `tags` / `tagsMatch` / `sourceRef` filter by the memory an observation was stored with. |
| `listMeasurements` | HOW-MUCH — single observations, newest first (server v0.225.0+), by exact `metric`, `unit` / `unitMode` (`all`, `unitless`, `exact`), `start` / `end`, and the filters above. No default window and no 365-day limit. Pages with `cursor`. |

### Tags and the neural graph

| Method | What it does |
|--------|--------------|
| `listTags` | Tag vocabulary with counts and recency. `prefix` narrows by spelling; `withTags` is a multi-tag AND drill-down that also excludes those tags from the result — the two compose into server-side faceted browsing with no local index. A drill-down calls the REST tags endpoint on every server, because the MCP tool has `with_tags` only from server v0.77.0 and an older one ignores it; the result has the same shape. Its `context_name` is the one the endpoint sends (server v0.77.0+), else one MCP `list_tags` call names the context, once per client. Its values are trimmed and blank ones dropped, and at most 50 of up to 200 characters each are accepted. Over MCP a reply holds at most 200 tags whatever the `limit` (v0.82.0+), with `has_more: true` when more matched; there is no cursor, so narrow with `prefix` or `minCount`. |
| `explore` | Graph traversal from a seed memory (`depth` 1–5, `minWeight`). |
| `listEdges` | Edges touching a memory, incoming and outgoing, deduplicated, heaviest first. Each direction is cut at `limit` (the server's default is 50 from v0.82.0, its maximum 200), and the tool has no cursor: when the server's default or its clamp cut a direction (`outgoing_has_more` / `incoming_has_more`), the client logs a warning (to `console.warn` unless the client's `warn` option routes it); raise `limit` or `minWeight`, or narrow `edgeTypes`. `minWeight` is always sent, `0.0` unless set, so every edge comes back: the server's own default is 0.05 since v0.117.0, which hides weak automatic edges. |
| `createEdge` / `updateEdge` / `deleteEdge` | Manual edge curation. `(sourceId, targetId)` is the identity; self-loops are rejected. No direction check: for a `supersedes` edge the caller owns the direction, source newer and target older (see [Supersede suggestions](#supersede-suggestions)). |
| `findDuplicates` | Near-duplicate pairs above `threshold` (0.5–1.0, default 0.90). |
| `feedback` | Record whether a recalled memory was useful — an append-only signal in its own lane, not a memory edit. |

### Contexts

| Method | What it does |
|--------|--------------|
| `listContexts` | The contexts you can see, most recently used first, as a slim name→id directory (`id`, `name`, `is_private`, `is_locked`, `last_used_at`; server v0.73.0+). `nameContains` filters (server v0.73.0+; older servers ignore it and return every context); `includeSummary` (capped at 300 chars), `includeDetails` (full `summary` + `embedding_model`) and `includeStats` (`memory_count`) add fields. From v0.169.0 the connection selects the workspace by scoped API key, MCP URL, then current workspace. From v0.170.0 `count` is the visible count before filtering, and older servers report quota usage. `total` is the page size. `can_create` and the response `limit` describe workspace-wide capacity. `hint` can explain an empty directory or a full workspace with hidden contexts. From v0.82.0 the directory is paged — 100 contexts a page, 20 with `includeDetails` and no `nameContains` — with `has_more` / `next_cursor`: pass `next_cursor` back as `cursor` for the next page, with the same `nameContains`. With a `nameContains` filter, `matched` (v0.207.0+) is how many contexts it matches across every page. `limit` sets the page size, 1-200; more than 20 with `includeDetails` and no non-blank `nameContains` throws before any request, as the server would refuse it. Servers before v0.82.0 ignore `limit` and `cursor` and return every context. `nameContains` is sent trimmed, and not at all when blank. There is no `maxChars`: the page's 20,000-character budget is fixed, and a v0.82.0+ server refuses an argument `list_contexts` does not declare. The envelope's `limit` is the plan's context maximum, not the page size. `workspaceId` (v0.177.0+, sent only when set) lists another workspace the account is a member of instead of the connection's: then `count` / `total` describe that workspace, `limit` and `can_create` are absent, and an empty listing's `hint` says contexts there are created from a connection to it (`/mcp/w/<id>`). A workspace the caller is not a member of (or, under a workspace-scoped API key, any but the key's) throws `KaguraPermissionError` (`permission_denied`); a suspended one `KaguraError` `workspace_suspended`; one where the account has no seat `KaguraFeatureNotAvailableError`; a non-UUID, or the option on a server from v0.82.0 to v0.176.x, `invalid_argument` (one before v0.82.0 ignores it and lists the connection's workspace); a blank `workspaceId` throws before any request, as the server would read it as none. From v0.177.0 the reply also carries `other_workspaces` (how many other usable workspaces the account has, when there are any; never under a workspace-scoped key) and `workspaces_hint` (left out on the `google` / `microsoft` views). |
| `listWorkspaces` | The workspaces the account is a member of (MCP `list_workspaces`, memory-cloud v0.177.0+), typed `AccountWorkspaceList`: `workspaces: [{id, name, role, current, usable, reason?}]` and `total`. `usable` says whether `listContexts({ workspaceId })` lists it now, `reason` why not (`workspace_suspended`, `feature_not_available`). The tool is in the `full` profile only but callable from any URL (except one with `strict=1` that does not list it, v0.229.0+); a workspace-scoped API key sees only its workspace; it answers while the connection's workspace is suspended and is exempt from the daily MCP call limit. An older server throws `KaguraError` `unknown_tool`; a reply the model cannot read, `KaguraResponseError`. |
| `createContext` | New context. Throws `KaguraQuotaError` when the workspace limit is reached. The SDK checks `can_create` from a one-row `listContexts({ limit: 1 })` page first. When `count` is below the workspace limit, the pre-check error reports the limit and sets `current` to `null`. Its `gate` and plan fields are `null`. Also throws `KaguraFeatureNotAvailableError` for a shared one (`isPrivate: false`) on a plan without shared contexts (server v0.75.0+). `embeddingModel` cannot be changed through the API afterwards (an operator can migrate it server-side, v0.66.0+). `resourceId` is deprecated and no longer sent, since the server ignores it: set it with `updateContext`, or use `setupResource`. |
| `getContextInfo` | Metadata plus, by default, a memory-count breakdown. On server v0.74.0+ also a trimmed `guardrails` block: absent when the MCP URL carries `?guardrails=off`, `null` when the server's read failed; its `provenance` (v0.79.0+) labels the items as notes context editors stored, not operator instructions. `search_config` carries `fusion` / `fusion_effective` (v0.178.0+), `user_facts_lane` (v0.184.0+) and `user_fact_mark_state` (v0.190.0+: `off`, `on`, `plan` or, from v0.193.0, `context_off`, whether the deployment runs the user-fact mark for the context's workspace; left out when the server could not determine it) and `user_fact_mark` (v0.193.0+: `auto` or `off`, the context's own setting). From v0.193.0 `context.store_turns` (`StoreTurnsBlock`: `enabled`, `send`, `reason?`, `type`, `retention_days`) is present only while the context stores turns (a missing key means do not send), and `stats.turn_memories` counts its stored turns when there are any; from v0.194.0 `stats.turns_unjudged` counts those the user-fact mark has not judged yet, when above 0. From v0.212.0 `search_config` carries the user facts lane's caps when set (`user_facts_lane_rows`, `user_facts_lane_chars`), and `stats.user_facts_lane` (`UserFactsLaneStats`) the lane's size against them; from v0.213.0 `search_config.sleep_jobs` (switch to state: `on`, or why the job does not run) while an experimental Sleep job switch of the context is on, even where the deployment has the jobs off (`deployment_off`), and `stats.topic_bundles` / `stats.topic_bundles_stale` while the topic bundle job is on, for the person's own credential. A server from v0.115.0 to v0.191.x also sends `llm_selector_enabled` / `llm_selector_effective`, which are no longer `SearchConfig` fields (they stay in the returned object). |
| `updateContext` | Change display name, summary, usage guide, visibility, lock. `isPublic: true` is plan-gated and throws `KaguraFeatureNotAvailableError` on a plan without public contexts. `storeTurns: false` (memory-cloud v0.193.0+, sent only when set; an older server refuses it with `invalid_argument`) turns [stored conversation turns](#stored-conversation-turns-memory-cloud-v01930) off. Turning them on is not offered: from v0.195.0 only a person in the web UI does it, and `storeTurns: true` throws before any request (`storeTurnsAck` was removed in SDK 0.25.0). A context that stores turns, or still holds stored turns, cannot be made public or given a resource id (`KaguraError` `code` `"conflict"`, `details.reason` `store_turns_on` / `stored_turns_remain`). A context a connected feed manages is refused for every option, before anything changes (v0.229.0+: `"conflict"` with `details.management_mode`). |
| `getStoreTurns` | The `store_turns` setting of a context over REST (`GET /api/v1/contexts/{id}/store-turns`, memory-cloud v0.193.0+, read access): `enabled`, `send`, `reason`, `type`, the retention periods, `turn_count`, from v0.194.0 `unjudged_count` (of those, the turns the user-fact mark has not judged yet; a daily catch-up judges them later, so the count promises no judgement) and `unjudged_hold_days` (days past the retention period such a turn is kept where the mark runs; `0`: removed at the period), `can_change` / `disabled_reason` (from v0.195.0 `"web_session"` for an API key or OAuth token that could otherwise turn it on: a person does it in the web UI), `can_turn_off` (v0.195.0+) and the notice with its `notice_version` (`StoreTurns`; `"2"` from v0.194.0, `"3"` from v0.195.0). A server before v0.193.0 answers `KaguraNotFoundError`. |
| `setStoreTurns` | Turn it off or set its retention period over REST (`PUT`, with a user credential): `enabled: false` (from v0.195.0 also the creator of the private context whatever their workspace role, and while the workspace is over its capacity) and `turnRetentionDays` (1–365, or `null` to reset it to the deployment's default; context owner or workspace owner/admin; set only here or in the web UI). `enabled: true` throws before any request (from v0.195.0 an API key or OAuth token cannot turn it on; `ack` was removed in SDK 0.25.0). A role or agent-credential refusal is a `KaguraPermissionError`. |
| `deleteContext` | Delete by id. Locked contexts are refused. |
| `mergeContexts` | Copy every memory of one context into another; `deleteSource: true` then soft-deletes the source. Both must share an embedding model and workspace. The reply comes back as sent: `merged` counts the memories and, from memory-cloud v0.225.0, `merged_observations` the measurements copied with them (an older server copies none). `remember`'s idempotency keys are not copied, and a second merge copies everything again. |
| `updateSearchConfig` | Hybrid-search weights (must sum to 1.0 ±0.01), reranking (`useRerank`, which a `recall` that omits it follows) and the reranker (`voyage`, `cohere` or `self_hosted`), reinforce re-rank (`reinforceEnabled`, `reinforceMaxBoost`, `reinforceRequireHostArbitration`) and query routing (`routingMode`). `fusion` (v0.178.0+, sent only when set, not checked locally) picks how hybrid recall fuses its two legs: `auto` (the default: `weighted` when the weights are not 0.6 / 0.4, else the deployment's `HYBRID_FUSION`), `rrf` (suits conversation and work history) or `weighted` (with a higher `semanticWeight`, suits documents and manuals); the server refuses another value with `invalid_search_config`, a server from v0.82.0 to v0.177.x refuses the argument with `invalid_argument`, and one before v0.82.0 ignores it (success, nothing stored). The weights and reranker settings need context editor or above (`KaguraPermissionError`); a context that does not exist, or that the caller cannot reach, throws `KaguraNotFoundError` (`context_not_found`, v0.126.0+; older servers answered `permission_denied`). Returns the whole updated `config`, the only place the reinforce and routing fields come back; it also carries the content-chunk state (`content_chunks_enabled`, `_effective`, `_supported`, `_can_change`, `_disabled_reason`, `_in_use`, `_limit`, `_backfill_pending`, and `embedding_provider`; v0.110.0–v0.113.0) and from v0.178.0 `fusion` with `fusion_effective`, the fusion recall resolves it to (`weighted`, `rrf` or the deployment's `keyword_floor`). `contentChunksEnabled` (v0.110.0+; on, memory content — not only summaries — goes to the embedding and rerank providers) turns content chunks on or off; it needs the context owner or a workspace owner/admin, and where the deployment gates it by plan, the plan's feature and a free slot (`KaguraFeatureNotAvailableError` / `KaguraQuotaError`). The recall LLM selector switch is gone (SDK 0.24.0): `llm_selector_enabled` is never sent, and an option of that name is ignored. memory-cloud v0.115.0 to v0.190.x still act on the stored flag (v0.191.0 keeps it with no effect, v0.192.0 refuses the MCP argument with `invalid_argument`); switch it there in the web UI or over REST. A reply from such a server still carries the `llm_selector_*` keys, which are no longer `SearchConfig` fields. Write back the stored `*_enabled` flag and `fusion`, never `*_effective` / `fusion_effective`. `userFactsLane` (v0.184.0+, sent only when set; `false` turns it off) switches the context's user facts lane, which adds `user_facts` to its recall replies (see [Recall result shape](#recall-result-shape)); `config.user_facts_lane` echoes it, and a server from v0.82.0 that predates it refuses the argument with `invalid_argument`. It takes the role of the other search settings, except while the deployment marks memories about the user (v0.189.0+): then only the context owner or a workspace owner/admin may change it (`KaguraPermissionError`, `requiredRole` `"owner"`), and sending the stored value is a no-op. `config.user_fact_mark_state` (v0.190.0+, computed by the server, never sent) says whether the deployment runs that mark for the context's workspace: `off` (it does not), `on` (memories of the context are judged while the lane is on) `plan` (the mark is a plan feature the workspace's plan lacks: the lane returns `fact` memories only) or, from v0.193.0, `context_off` (the mark is available and this context has it off); it is left out when the server could not determine it. `userFactMark` (v0.193.0+, `"auto"` or `"off"`, sent only when set; a server before v0.193.0 refuses the argument with `invalid_argument`) keeps the context's memories away from the judge model of that mark (`"off"`: the lane returns `fact` memories only, stored marks are kept and not read) without turning the lane off; `config.user_fact_mark` echoes it. It needs the context owner or a workspace owner/admin in every deployment (`KaguraPermissionError`, `requiredRole` `"owner"`), sending the stored value is a no-op, it is accepted while the lane is off, and one call with `userFactsLane: true, userFactMark: "off"` turns the lane on with the mark off. The lane's row and character caps and the experimental Sleep job switches (v0.212.0+ / v0.213.0+) have no option here, since the MCP tool takes none: they are set in the web UI or over REST, and `config` does not echo them. |
| `setupResource` | Context + resource entity + ingestion token in one transaction. The returned token is plaintext and shown once. The context is named `name`, or `resourceId` when that is omitted. `summary` is deprecated and no longer sent, since the server ignores it: set it afterwards with `updateContext`. Plan-gated: throws `KaguraFeatureNotAvailableError` on a plan without resources. |

### Agent run-state

Ephemeral, TTL-bounded, and excluded from recall — deliberately not memories.

| Method | What it does |
|--------|--------------|
| `setState` / `getState` | Key/value at `(contextId, key)`. A value takes at most 16,384 characters as compact JSON, measured as the server measures it; a longer one throws before any request, on every server. Omit `key` on read to list the live entries: from v0.82.0 a page at a time in key order, with `has_more` / `next_cursor` (pass it back as `cursor`) and `omitted_keys` for values too large for the page. `limit` (1-200, default 50) and `maxChars` (10,000-100,000 characters, default 20,000) size the page, each checked before any request; servers before v0.82.0 ignore all three and return every entry. `cursor`, `limit` or `maxChars` with `key` throws. |

### Sleep maintenance

| Method | What it does |
|--------|--------------|
| `getSleepHistory` | Recent runs, newest first. Since v0.138.0 the server lists Sleep runs only unless `source` says otherwise (`"analysis"` for the rows Memory Analysis writes for its LLM spend, `"all"` for both), and each row carries `source`; older servers have no filter. From v0.186.0 each row carries `budget_limited_phases`, `{phase: "skipped" | "cut"}` (`{}` when the run's budget limited no phase; absent from an older server), as does `getSleepReport`'s report. |
| `getSleepReport` | One run in detail, including the per-action audit log. `contextId` is not sent: the server finds the run by `reportId`. From v0.82.0 the log comes a page at a time (`actionsLimit`, default 50, at most 200; `maxChars` 10,000–100,000): while `actions_has_more` is true, pass `actions_next_cursor` as `actionsCursor`. An action too large for its page has `details_omitted` and `details_total_chars` instead of `details`; an analysis report carries a `note` (v0.140.0+). From v0.213.0 `withheld` (`{lane_select_actions, reason, help}`) says that the server left the experimental lane picker's part out, because the credential is not the person's own (agent-bound, delegated or a connector key): `action_count` does not count those actions, and `lane_select_actions` can be 0 when only the result block was left out. |
| `rollbackSleepRun` | Reverse a completed or degraded run. The server commits per step, so a partial rollback is possible: it throws `KaguraPartialRollbackError` instead of returning, and the steps it did reverse stay reversed. There is no retry: the report is now `failed`, and the server will not roll back a `failed` report again. `err.summary` has the same counts a clean run returns, and the actions in `err.summary.errors` were not reversed and need handling some other way. `chunks_requeued` / `points_requeued` (v0.112.0+) count restored memories queued for the embedding sweep to rebuild — not errors. `related_indexes_reverted` (v0.153.0+) counts the undone entries of the server's opt-in Sleep related index; the server sends it only when at least one was undone, and `kagura-memory sleep rollback` prints 0 otherwise. `supersede_links_reversed`, `supersede_links_kept` and `supersede_candidates_restored` (v0.188.0+) count the undone `apply_supersede` actions (links Sleep wrote from verified supersede suggestions, a deployment switch off by default): links removed, links left standing (changed or deleted since; not errors) and suggestions restored. From v0.213.0 the experimental Sleep jobs add `lane_picks_reversed`, `lane_picks_kept`, `lane_evictions_kept`, `lane_questions_withdrawn`, `lane_questions_kept`, `lane_answers_kept`, `bundles_reverted` and `bundles_kept` (a `_kept` counter is something left standing, not an error). The server sends each only when used, so read them as `?? 0`. A run with lane picker actions is refused on a credential that is not the person's own: `KaguraPermissionError` with `details.reason` `own_credential_required`, and nothing is changed. |

`getSleepReport` and `rollbackSleepRun`, and `kagura-memory sleep
report|rollback`, send `report_id` only. Their `contextId` is ignored and
now optional, so calls that pass it keep compiling; the CLI's
`CONTEXT_ID` is ignored too and stays a required positional, as in the
Python CLI, so scripts keep working. No memory-cloud release declares or
reads a `context_id` on `get_sleep_report` or `rollback_sleep_run`, and from
v0.82.0 the server refuses an argument a tool does not declare
([memory-cloud#1742](https://github.com/kagura-ai/memory-cloud/issues/1742)),
so up to 0.14.1 both methods and both commands failed every call there
with `invalid_argument`
([#79](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/79)).
The server finds the run by `report_id` and, from v0.126.0
([memory-cloud#2315](https://github.com/kagura-ai/memory-cloud/pull/2315)),
authorizes against the report's own context: read access for a report,
the editor or owner role for a rollback (`KaguraPermissionError` without
it; a workspace viewer cannot roll back). A report in a context the
caller cannot read throws `KaguraNotFoundError`, like a missing one. From
v0.140.0 `rollbackSleepRun` refuses a Memory Analysis report (`source:
"analysis"`), which records LLM spend and has no Sleep actions, with
`analysis_report`, a plain `KaguraError`
([memory-cloud#2547](https://github.com/kagura-ai/memory-cloud/issues/2547)).

### Workspace and server

| Method | What it does |
|--------|--------------|
| `getServerInfo` | Version, deployment feature flags, and (v0.69.0+) the reranker defaults new contexts start with, under `search_defaults` (from v0.112.0 also `content_chunks_enabled`, a new context's chunk setting). `content_chunks_require_plan` (v0.113.0+) and `llm_selector_require_plan` (v0.115.0+) say the deployment gates those features by plan; `llm_selector_require_plan` is deprecated: always `false` in v0.191.0, and v0.192.0 no longer sends it. `user_fact_mark_require_plan` (v0.190.0+) says the user-fact mark is a plan feature: only workspaces whose plan has it are judged, and nothing is refused. `user_fact_mark`, `store_turns` and `content_chunks` (v0.200.0+) say the user-fact mark runs here, the deployment can store conversation turns at all, and the vector store keeps content chunk vectors. `sleep_experimental_jobs` (v0.212.0+) says the deployment runs the experimental Sleep jobs. |
| `checkServerVersion` | Compare against `MIN_SERVER_VERSION` (0.75.0). Advisory: logs, and never throws on an old version; a body that is not a `ServerInfo` throws `KaguraResponseError`, as in `getServerInfo`. Reads the version as the Python SDK does: `v0.75.0`, `0.75.0+build` and `0.75.0.post1` meet it, a pre-release of it (`0.75.0-rc1`, `0.75.0rc1`, `0.75.0.dev1`) does not, and a version it cannot read (`0.75`, `main-abc123`) is not compared. |
| `getUsage` | Workspace quota and usage: `used` / `limit` for memories, contexts, members and today's MCP calls. `capacity_lock` is `null` unless the workspace is over its Free capacity (memory-cloud v0.99.0+; absent before): then the same figures `KaguraCapacityLockedError` carries, with `help` and, before v0.221.0, `cleanup_url`. A `capacity_lock` the Python SDK's `CapacityLock` model refuses throws `KaguraResponseError`. `turn_memories` (`{used, limit, percentage}`, memory-cloud v0.193.0+) is the workspace's pool of stored conversation turns, present when the deployment stores turns for the workspace's plan (from v0.200.0: the switch, the retention job and the user-fact mark on and, where the mark is plan-gated, a plan with it) or the workspace holds some; stored turns never count in `memories`. |
| `getMemoryStats` | Per-memory usage stats, sortable and paged. |
| `getEmbeddingStatus` / `listEmbeddingModels` | Embedding backend state and the models available for `createContext`. A failed row's `embedding_attempted_at` (v0.95.0+) is when its embedding last failed. |
| `getToolDefinitions` | Raw MCP `tools/list` output, including tools this SDK does not wrap yet: the view `mcpUrl`'s query selects, not every tool. A bare URL lists the `core` profile on memory-cloud 0.93.0+ (21 tools on 0.141.0, 22 from 0.208.0), `?profile=full` all of them (74 on 0.210.0, 75 from 0.213.0, 77 from 0.225.0), `?add_tools=a,b` (v0.129.0+) adds names to the profile, `?tools=a,b` is an allowlist, and `?profile=google` / `?profile=microsoft` (v0.158.0+) list `core` without `describe_tools` and `guide`. `tools/call` does not read the view, so every method of this client works on any URL — except on a `google` / `microsoft` URL without `?tools=`, where `describeTools()` and `guide()` throw `KaguraError` `unknown_tool`, and on a URL with `strict=1` (v0.229.0+), where every tool this listing leaves out is refused (`KaguraPermissionError`, `details.error_code` `MCP-STRICT-001`); only `recall`'s `explore_hints` need `explore` listed. The result is read as the Python SDK's `ToolListResponse`: each definition passes through unread, a result without `tools` lists none, and one that is not an object or whose `tools` is not a list of objects throws `KaguraResponseError` (`operation` `KaguraClient.get_tool_definitions`) rather than reading as an empty list. |
| `callRawTool` | Call any MCP tool by name — the escape hatch for tools with no typed wrapper. Args pass through verbatim (wire form: `context_id`, not `contextId`) and the result is untyped. Prefer a wrapper where one exists; use this so a missing one is a detour, not a dead end. |
| `close` | Drop the MCP session. The next call re-initializes automatically. |

The advisory warnings `checkServerVersion` and `listEdges` log go to
`console.warn` unless the client is built with a `warn` option:
`new KaguraClient({ warn: (message) => logger.warn(message) })` routes
them, and `warn: () => {}` silences them.

Agent Registry and binding methods are covered in
[Agent control plane](#agent-control-plane-memory-cloud-v0490) below.

### Workspace member context access (memory-cloud v0.144.0+)

Use a workspace owner's API key with `WorkspaceClient`. A workspace-bound key
can manage only its own workspace. The server rejects OAuth on these routes.

```ts
await client.addMember(workspaceId, userId, { role: "viewer", allowedContextIds: [] });
const { contexts } = await client.getMemberContextAccess(workspaceId, userId);
await client.setMemberContextAccess(workspaceId, userId, [contextId]);
```

Omitting the list on add uses the server default. Passing `null` to the setter
restores role defaults, and `[]` grants a member or viewer no shared contexts.
Owners and admins retain access to shared contexts. Creators and their linked
accounts retain access to their own private contexts regardless of this list. Each assignable context
includes `is_own_private`. The existing positional role argument still works.

For context roles, create a session client with
`new WorkspaceClient({ baseUrl, session: true, fetch: sessionFetch })`.
On Node the supplied fetch must carry the signed-in user's session and CSRF
credentials. Call `addContextMember(contextId, userId, "editor")` on that client;
on a client built with an API key or OAuth it throws an `Error` before any
request (from 0.18.0; it used to send the request with no credential). A context outside the member's list raises
`KaguraContextNotInAccessListError` with `details.reason` equal to
`context_not_in_access_list`. A workspace owner or admin may explicitly retry
with `extendAccessList: true`. The response reports `access_list_extended`.

### Workspace operation history (memory-cloud v0.154.0+)

`listOperationHistory(workspaceId, options)` reads the workspace's operation
history, newest first. The route accepts a signed-in **web session only**:
build the client with `session: true`. A client built with an API key, an OAuth
profile or a resource token throws an `Error` before any request and never
switches to another credential. On Node the supplied fetch must carry the
session cookie; in a browser the request is sent with `credentials: "include"`,
and the default `fetch` (or `window.fetch` passed as `fetch`) works as it is,
with no `.bind(window)`.

```ts
const history = new WorkspaceClient({ baseUrl, session: true, fetch: sessionFetch });
const filters = { operation: "member.access_changed", since: new Date(Date.now() - 7 * 86_400_000), limit: 50 };
let page = await history.listOperationHistory(workspaceId, filters);
while (true) {
  for (const event of page.items) {
    console.log(event.occurred_at, event.actor_name ?? event.actor_user_id, event.operation, event.changed_fields);
  }
  if (page.next_cursor === null) break;
  // The same filters with the cursor: it continues that result set.
  page = await history.listOperationHistory(workspaceId, { ...filters, cursor: page.next_cursor });
}
```

The filters combine: `query` (up to 120 characters, over actor names and ids,
target/context/agent/credential ids, operation names and changed-field names),
`contextId`, `actor`, `agentId`, `operation`, `targetType`, `outcome`, `since` /
`until` (a `Date`, or an ISO 8601 string with an explicit offset; a naive string
is refused, as the server refuses it, and so is a Unix time, which the server
would read as UTC), `limit` (1–100, server default 30) and
`cursor`. Pass `next_cursor` back unchanged; it is opaque. Unset options are not
sent.

- The caller must be a workspace **owner or admin**, and the workspace's plan
  must include `operation_history` (**Pro and Max**, or a custom plan that
  includes the feature). A missing or expired session is `KaguraAuthError`. The
  server answers a caller who is not an owner or admin, not a member, or asks
  for a workspace that does not exist with the same `403 AUTH-101`
  "Insufficient permissions" and no details: `KaguraPermissionError`, with
  `requiredRole` `null`. The plan gate is `KaguraFeatureNotAvailableError`. The
  route never answers 404 itself: a `KaguraNotFoundError` means a server before
  v0.154.0, which has no such route. A refusal is never an empty page.
- The page comes back as its model reads it: values the server sends in a lax
  form are read into the declared types (`"12"` for `total` is `12`),
  `occurred_at` is in pydantic's JSON form, and unknown keys are kept.
- An event records ids, the operation, its outcome, a count and the **names** of
  the changed fields: no contents and no before/after values. Reads and searches
  are not recorded, and the history is not a full audit ledger.
- A private context's history is shown only to its creator, even to workspace
  owners and admins.
- `credential_id` / `client_id` name the API key or OAuth client a programmatic
  call used. A shared credential identifies the credential and its account, not
  the person who used it.
- Recording starts with server v0.154.0 (or when a workspace moves to an
  entitled plan); nothing is backfilled.
- Events are kept for `retention_days`: 90 days, plus any retention add-on.
- `total` is capped at 1,000; past that `total_capped` is `true`, and paging
  still reaches every match.

### Permission model (memory-cloud v0.126.0+)

The server decides who reaches which context, the same way on every MCP
tool and REST route. A workspace owner or admin reaches every shared
context. A member or viewer reaches the contexts its
`allowed_context_ids` names; with no list, a viewer reaches every shared
context and a member none. A context outside the list answers as one
that does not exist, `KaguraNotFoundError`; `KaguraPermissionError` is
for a context the caller reaches with too low a role. A workspace viewer
is read-only, even in a private context it created. Resource tokens are
workspace-scoped (v0.94.0): an owner lists and revokes every token of
the workspace, whoever minted it, and another workspace's token answers
404 (v0.97.0). `deleteContext` soft-deletes the context's files with it,
and `mergeContexts({ deleteSource: true })` moves the source's files to
the target (v0.101.0). A `supersedes` edge from `createEdge` /
`updateEdge` needs both memories to be the caller's (v0.132.0), else
`KaguraPermissionError`. On a memory carrying `details.tool_trigger` an
accepted supersede suggestion is a guardrail edit (context editor or
above, a user credential), which its `acceptance` reports as
`not_writable` (v0.142.0).

## Stored conversation turns (memory-cloud v0.193.0+)

A context can store whole conversation turns, the user's message and the
assistant's reply, unchanged, as memories of type `conversation`
(memory-cloud#3091). The setting, `store_turns`, is off by default, only for
private contexts (not shared or public, no resource id, no share key, not a
connector destination), and only where the deployment stores turns and runs
the user-fact mark (for the plan, where the mark is a plan feature). Stored
turns count in a pool of their own (`quota_type` `turn_memories` and
`turns_per_day`), are removed after the context's retention period unless
the user-fact mark marked them, they are pinned or linked, and are left out
of `listMatching`, `listMemories`, `changesSince` and the `bootstrap` changes
unless `includeTurns` is set; `recall` and the user facts lane return them.

**Turning it on is a person's decision, made in the web UI.** From
memory-cloud v0.195.0 (#3104) the server refuses to turn it on with an API
key, an OAuth access token or MCP, so that a person reads the notice
(`getStoreTurns` reports `disabled_reason` `"web_session"` to such a
caller), and this SDK no longer offers it: `updateContext({ storeTurns:
true })` and `setStoreTurns({ enabled: true })` throw before any request,
and `storeTurnsAck` / `ack` are gone (SDK 0.25.0). Turning it off stays:
`updateContext({ contextId, storeTurns: false })` or `setStoreTurns({
contextId, enabled: false })`, which the creator of the private context may
send whatever their workspace role (`can_turn_off`). Turning it on also
turns the context's user facts lane on, and is refused while its
`user_fact_mark` is `off`; while it is on, the lane cannot be turned off and
the mark cannot be set to `off` (`conflict`, `reason` `store_turns_on`). The
retention period (`turnRetentionDays`, 1–365 days, `null` for the
deployment's default) is set with `setStoreTurns` or in the web UI only.

**The sending contract** (the server's guide topic `store_turns`): read
`context.store_turns` once per session from `bootstrap` or `getContextInfo`,
and send turns only when it is present and `send` is `true`; a missing key
means do not send. Write one memory per finished turn with the block's
`type`, the turn unchanged as `content` and a short `summary`, with no pin,
guardrail, supersede or link (`rememberBatch` for several; a retry uses
`updateMemory({ externalId })` so it replaces rather than duplicates; from
v0.195.0 the replacement of a stored turn must itself have the type
`conversation`, and an edit cannot give another memory that type). Stop for
the session on a `KaguraStoreTurnsOffError` (v0.195.0+: the context does
not store turns, nothing was stored; v0.193.0 – v0.194.x stored such a write
as an ordinary memory with the lint code `store_turns_off` instead), on a
`KaguraFeatureNotAvailableError` whose `storeTurnsPaused` is set, and on a
`KaguraQuotaError` whose `quotaType` is `turn_memories` or `turns_per_day`;
drop a turn that meets any other refusal and go on (among them a `conflict`
with `details.reason` `store_turns_changed`: a turn-off committed while the
turn was being written, nothing was stored). `rememberBatch` throws
none of these for an item: they come back on the item's row in `results`,
as `error` `"conflict"` with `reason` `"store_turns_off"`, as `error`
`"feature_not_available"` with `store_turns_paused`, and as `error`
`"quota_exceeded"` with `quota_type` `turn_memories` or `turns_per_day`, so
check each row for the same stop conditions (when no item was written the
call throws `KaguraError` with `code` `"batch_failed"`, and the rows are in
`details.results`).

```ts
import {
  KaguraClient,
  KaguraFeatureNotAvailableError,
  KaguraQuotaError,
  KaguraStoreTurnsOffError,
} from "kagura-memory";

const client = new KaguraClient();
const session = await client.bootstrap({ contextId, include: ["pinned"] });
let block = session.context?.store_turns; // read once per session

async function onTurnFinished(user: string, assistant: string): Promise<void> {
  if (block?.send !== true) return; // absent, null or paused: send nothing
  try {
    const result = await client.remember({
      contextId,
      type: block.type,
      summary: user.slice(0, 80),
      content: `user: ${user}\nassistant: ${assistant}`,
    });
    // memory-cloud v0.193.0 – v0.194.x: a turn the context does not store is
    // kept as an ordinary memory with this lint code instead of being refused.
    if ((result.lint ?? []).some((entry) => entry.code === "store_turns_off")) block = null;
  } catch (e) {
    const stop =
      e instanceof KaguraStoreTurnsOffError ||
      (e instanceof KaguraFeatureNotAvailableError && e.storeTurnsPaused !== null) ||
      (e instanceof KaguraQuotaError && ["turn_memories", "turns_per_day"].includes(e.quotaType ?? ""));
    if (stop) block = null; // stop for this session; any other refusal drops this turn only
  }
}
```

`rollbackSession` leaves a forgotten stored turn deleted when its context is
no longer private or has a share key (skip `cause` `turn_not_private`) or
when the turn pool has no room (`turn_pool_full`). A server before v0.193.0
has none of this: it sends no block, refuses the new MCP arguments with
`invalid_argument`, and answers the REST route with `404`.

## Agent control plane (memory-cloud v0.49.0+)

`KaguraClient` wraps the RFC-0002 agent platform: the **Agent Registry**
(`registerAgent` / `listAgents` / `getAgent` / `updateAgent` /
`deleteAgent`), subtractive **context bindings** (`bindAgentContext` /
`listAgentBindings` / `updateAgentBinding` / `unbindAgentContext`), and
the session-start `getAgentBootstrap` call. Registry and binding methods are
**owner/admin-gated** server-side; `deleteAgent` is permanent and
cascades every API key bound to the agent (prefer
`updateAgent({ status: "retired" })` for operational retirement).
`listAgents` follows the server's cursor (memory-cloud v0.82.0+, 50
agents a page) and returns every agent, at most 50 pages; each row's
`description` is a 200-character preview there, with
`description_truncated` set when it was cut (`getAgent` returns it
whole).

```ts
// One-time provisioning (owner/admin): register the agent, bind its context
const agent = await client.registerAgent({ name: "ci-agent", framework: "claude-code" });
await client.bindAgentContext({ agentId: agent.id, contextId: "ctx-uuid", isDefault: true });

// Session start: rehydrate cognitive state in one call
const bootstrap = await client.getAgentBootstrap({
  agentId: agent.id,          // contextId omitted → default binding
  sessionId: "run-42",        // echoed in the correlation block
  query: "session summary",   // enables the trusted-only recall component
  maxChars: 40_000,           // whole-envelope budget (server v0.82.0+; default 20,000)
});
// Server v0.82.0+ loads 20 pinned memories by default here (pinnedCap raises it);
// bootstrap.context_summary_omitted / a component's truncated say what the budget took.
if (bootstrap.degraded) {
  // some component failed fail-soft; inspect bootstrap.components
}
if (bootstrap.components?.recall?.degraded) {
  // the recall ran keyword-only (degraded_reason says why); this also sets
  // the top-level flag above, since server v0.66.0
}
```

Deployed agents holding only an API key (e.g. an agent-bound member key)
can bootstrap over REST without an MCP session:

```ts
import { AgentsClient } from "kagura-memory";

const agents = AgentsClient.fromMcpUrl();
const bootstrap = await agents.bootstrap({ agentId: "agent-uuid" });
```

Requires memory-cloud **v0.49.0+** — older servers return MCP "tool not
found" / REST 404 on this surface. The SDK as a whole targets v0.75.0
(see [Installation](#installation)).

## Tool guardrails over REST (memory-cloud v0.74.0+)

`MemoryClient` serves a context's tool guardrails to a caller holding only
an API key, an agent-bound key included, with no MCP session:

| Method | What it does |
|--------|--------------|
| `getGuardrailDigest` | The rendered tool-triggered set for clients without tool hooks (`GET /api/v1/memory/guardrails/digest`). `target: "export"` (the default) returns the `AGENTS.md` block, between its marker lines, or `""` when the context has none; `"instructions"` returns the exact MCP server instructions this credential would receive, and `profile` / `tools` / `addTools` repeat the MCP URL's `?profile=` / `?tools=` / `?add_tools=` (`profile` `google` / `microsoft`, v0.158.0+, previews that view's base text with no digest; `addTools`, memory-cloud v0.129.0+, is validated and joined as the server reads the names, sent only when it names a tool, and refused before any request for more than 100 names or one starting with `-`). `tool_triggered_version` is the response header, `null` when absent. The text is returned as is. |
| `loadGuardrails` | The REST twin of `KaguraClient.loadGuardrails` (`POST /api/v1/memory/guardrails`): the same two lanes and truncation flags, without the context block (`context_id` and `context_name` are `null`). The set is read as the Python SDK's `GuardrailSet` model reads it, by the same reader `guardrails load` prints with: the model's fields only, in its order, `null` for an optional one left out (so `GuardrailItem`'s optional fields and `ToolTrigger.match` are typed nullable), and a `tool_trigger` that is no trigger `null`. A set missing a required field, a truncation flag included, or holding one of the wrong type (`pinned.0.type: Input should be a valid string`) raises `KaguraResponseError` (`operation` `MemoryClient.load_guardrails`) rather than read as complete. |

Both refuse a `contextId` that is not a UUID before any request, in the
Python SDK's words (`context_id must be a UUID, got '…'`), and send its
canonical form. The 404 (`KaguraNotFoundError`) is uniform: an unknown
context, one in another workspace, and one the credential may not read
all look the same, and so does a server older than v0.74.0 answering
`getGuardrailDigest`. That older server answers `loadGuardrails` with
`HTTP 405` instead, a `KaguraConnectionError`, so a caller that detects
an older server by catching `KaguraNotFoundError` must also expect the
405. An OAuth token's scope follows the HTTP method, so
`loadGuardrails`, a `POST`, needs `memory:write`: a `--read-only` login
loads the set over MCP instead.

```ts
import { MemoryClient } from "kagura-memory";

const memory = MemoryClient.fromMcpUrl();
const digest = await memory.getGuardrailDigest("ctx-uuid");
if (digest.text) {
  // The block between the kagura-memory:guardrails marker lines for AGENTS.md.
}
```

## The WHERE axis — geospatial memories

Any memory can carry a location under `details.location`, which makes it
reachable from `recallNearby()` — a deterministic spatial query (nearest
first, each result carrying `distance_m`), not semantic search.

```ts
await client.remember({
  contextId,
  summary: "Coffee shop with reliable wifi",
  content: "...",
  details: { location: { lat: 35.6812, lon: 139.7671, label: "Tokyo Station" } },
});

const near = await client.recallNearby({ contextId, lat: 35.68, lon: 139.76, radiusM: 500 });
```

`lat`/`lon` must be JSON **numbers** — argument coercion does not recurse
into `details`, so `"35.68"` is rejected server-side with HTTP 422.
`recallNearby()` returns a typed `RecallNearbyResponse`
(`results[].distance_m`); `MemoryLocation` and `NearbyMemory` are exported
too. Out-of-range coordinates throw locally rather than round-tripping.
Since server v0.82.0 each item carries `location` (its
`details.location`) instead of the whole `details`; `includeDetails: true`
returns `details` again, held to a reply budget of about 20,000
characters: from the last item backwards, one that does not fit carries
`details_omitted: true` and `details_total_chars` instead (read it with
`reference()`). Older servers always send `details`.

`listMemories()` filters by a bounding box instead (server v0.54.0+):
`latMin`, `latMax`, `lonMin` and `lonMax`, in any combination, keep only
memories with a location, and each item carries `location: { lat, lon }`
(`null` without one). `lonMin > lonMax` is the box across the
antimeridian. A server older than v0.54.0 ignores the bounds and returns
an unfiltered page.

```ts
const pacific = await client.listMemories({ contextId, lonMin: 170, lonMax: -170 });
```

> **Gotcha:** `updateMemory()` replaces `details` **wholesale** — the
> server does not deep-merge. Round-trip `location` when updating details
> or the memory silently drops off the spatial axis — or change only the
> keys you name with `detailsPatch` (memory-cloud v0.140.0+), which keeps
> `location`.

## The HOW-MUCH axis — measurement series

Numbers such as a weight, a daily revenue or a rep count go to a lane of
their own (server v0.54.0+): never embedded, never returned by `recall()`,
never merged or rewritten by Sleep. Keep prose ("hit goal weight") in
`remember()`.

```ts
await client.recordMeasurement({ contextId, metric: "weight_kg", value: 71.5, unit: "kg" });

const weekly = await client.recallSeries({ contextId, metric: "weight_kg", period: "week", agg: "avg" });
// weekly.series: [{ bucket: "2026-08-24T00:00:00Z", value: 72, count: 3 }, ...]
```

The lane is append-only: recording the same point twice stores two rows,
and nothing deletes one, except the retention window an operator can set
on the server (v0.55.0+, `SLEEP_MEASUREMENT_RETENTION_DAYS`), which Sleep
rollback cannot undo. `measuredAt`, `start` and `end` take an ISO 8601
string, sent as given (naive means UTC), or a `Date`. A series window
defaults to the last 30 days and spans at most 365; the server refuses a
wider one. The metric (1-64 characters), the value (a finite number) and
the unit (1-32 characters) are checked before any request, with the Python
SDK's messages. Both methods return the Python SDK's model, and a result
that does not read as one throws `KaguraResponseError`. On the command
line: `measure record` and `measure series`.

### What was recorded, and the single values

`listMeasurementMetrics` and `listMeasurements` (server v0.225.0+; an older
one answers `unknown_tool`) read the lane without aggregating it. A series is
an exact `(metric, unit)` pair: `kg`, `KG` and no unit are three, and nothing
is converted.

```ts
const { metrics } = await client.listMeasurementMetrics({ contextId });
// [{ metric: "weight_kg", unit: "kg", count: 42, latest_value: 71.5, latest_measured_at: "…" }, ...]

let cursor: string | undefined;
do {
  const page = await client.listMeasurements({ contextId, metric: "weight_kg", unit: "kg", cursor });
  for (const row of page.measurements) console.log(row.measured_at, row.value);
  cursor = page.next_cursor ?? undefined;
} while (cursor !== undefined);
```

`unitMode: "unitless"` keeps the observations recorded without a unit;
omitted, it is `"exact"` with a `unit` and `"all"` without. The cursor is
opaque and belongs to one context, one of the two lists and one set of
filters: repeat the filters with it, or the server refuses it
(`validation_error`). `limit` (1-100, default 50) may change between pages.
`start` (inclusive) and `end` (exclusive) are ISO 8601 or a `Date`, never a
Unix time or `"7d"`. Both methods call the MCP tools, as `recordMeasurement`
and `recallSeries` do; the REST twins
(`GET /api/v1/contexts/{context_id}/measurements/metrics` and
`…/measurements`) answer the same rows and are not wrapped.

### Numbers stored with a memory

`remember` takes `observations` (server v0.225.0+): the memory and its
numbers are written together, or nothing is. They need an `idempotencyKey`,
your own and one per write, so a call that ended without an answer can be
repeated:

```ts
const run = await client.remember({
  contextId,
  summary: "Morning run along the river",
  content: "Easy pace, light rain.",
  tags: ["training"],
  observations: [
    { metric: "distance", value: 5.2, unit: "km" },
    { metric: "duration", value: 31, unit: "min", measuredAt: "2026-12-27T07:00:00Z" },
  ],
  idempotencyKey: "run-2026-12-27",
});
// run.measurement_ids: one id per observation, in the order given
```

A first write answers `replayed: false` (memory-cloud v0.226.0+; v0.225.0
sent no key then, so test `replayed === true`). The same key with the same
request returns the first call's ids with `replayed: true` and writes
nothing, for as long as the memory exists; with another request it throws
`KaguraError` with `code` `"idempotency_key_reused"` and writes nothing. The key (1-128 characters of
`A-Z a-z 0-9 . _ : -`) is yours in one context. Each observation is checked
as `recordMeasurement` checks its own (`observations[1]: metric must be …`).
Those without `measuredAt` take the memory's creation time, one microsecond
apart, so several values of one metric keep the order given.

An observation stored this way carries the memory's `memory_id` in
`listMeasurements` and is read, `recallSeries` included, only while the
memory is readable: `forget` hides it, `restoreMemory` brings it back. `tags`
(with `tagsMatch` `"any"` or `"all"`) and `sourceRef` on the two lists filter
by that memory, by its current tags; an observation from `recordMeasurement`
belongs to no memory and never matches them. `rememberBatch` takes neither
option: an item with `observations` or `idempotency_key` fails with
`invalid_argument`. `mergeContexts` copies the observations with their
memory, not the key.

From memory-cloud v0.230.0 a memory says how many numbers are stored with
it: `measurement_count` on a `reference` memory, on `recall` rows
(`user_facts` included, every `verbosity`) and on `listMatching` rows, and
from v0.231.0 on `listMemories` rows. It is a positive integer; the key is
absent, never `0` or `null`, when there are none, on an older server, and
when the server could not read the counts. No other call's rows carry it
(`recallNearby`, `recallUpcoming`, `loadPinned`, `explore`, `bootstrap`,
`getAgentBootstrap`).

On the command line: `remember --observations '[…]' --idempotency-key
KEY`, `measure metrics` and `measure list`.

## Upload and ingest progress

`FilesClient.upload` and `ResourceClient.ingestEvents` take an
`onProgress` callback, the Python SDK's `logger=` hook. Each event is the
Python CLI's NDJSON line without its `v` and `ts`: `stage`, `kind`
(`action`, then one `success` or `error`, the last event, even when the
call throws), and `msg` and `detail` when they are not empty. Without a
callback nothing is emitted, and a callback that throws, or an `async` one
that rejects, is ignored; its promise is not awaited.

```ts
import { FilesClient, type ProgressEvent } from "kagura-memory";

const files = FilesClient.fromMcpUrl();
await files.upload({
  contextId: "workspace-uuid",
  source: "./report.pdf",
  onProgress: (e: ProgressEvent) => console.error(e.stage, e.kind, e.msg),
});
```

An upload reports `reserve`, `upload` and `confirm`, then `complete`: a
`success` with `{ file_id, size_bytes }` (`{ file_id, deduped: true }` for
a 409 dedup hit), or an `error` with how far it got,
`{ reserved_file_id, uploaded, confirm_started, confirmed }`;
`confirm_started` without `confirmed` means the file may be finalized
after all, so check before uploading again. A batch reports
`ingest_events`, then `{ created, failed }` or
`{ events_attempted, resource_id }`. A 2xx answer neither call can read (a
batch answered with `null`; a reserve, a confirm or a 409's existing file
that the Python SDK's `FileReserveResponse` / `FileObject` model refuses,
such as a confirm with no `created_at`) ends the stream with that `error`
and throws a `KaguraResponseError` in the Python SDK's words, a reserve
before the PUT; such a confirm is not `confirmed`. A reserve whose
`file_id` is `.`, `..` or empty ends it the same way, before the PUT, with
this SDK's own message (`file_id must be a file id, got "..": …`); the
Python SDK accepts it and confirms at another route. `list` and
`downloadUrl` read their body through the Python SDK's model too
(`FileObject` for each item of a bare list, else `FileListResponse`;
`FileDownloadUrlResponse`), and throw the same error for one it refuses. Every `FilesClient` method refuses a
`contextId` that is not a UUID in the Python SDK's words (`context_id must
be a UUID; got '…'`), and sends a `{braced}`, `urn:uuid:` or dashless one
in its canonical form.

`list` takes two filters (memory-cloud v0.145.0+), each sent only when set:
`scope` (`"all"`, the unchanged listing, or `"workspace"`, only the
workspace-shared files, those bound to no context) and `bindingContextId`
(only the files bound to that context, among the contexts the caller may
access; the wire `context_id`, the field `upload`'s `bindingContextId`
binds a file with, while `contextId` is the wire `workspace_id`). A `scope`
other than the two, a `bindingContextId` that is not a UUID, and `scope:
"workspace"` beside a `bindingContextId` (the server answers 422) throw
before any request. `kagura-memory files list` takes `--scope [all|workspace]`
and `--binding-context-id`, and the combination is a usage error. **A server
before v0.145.0 ignores both parameters, as it ignores `cursor`, and returns
the unfiltered listing. Every row carries its `context_id`, so `list` checks
the reply: a row bound to a context under `scope: "workspace"`, or a row not
bound to `bindingContextId` (compared as canonical UUIDs, in any case), proves
the filter was ignored, and the call throws a `KaguraError` naming
memory-cloud v0.145.0 instead of returning the unfiltered listing. `scope:
"all"`, no filter and an empty listing are not checked. `null` for either
option means not set.**

```ts
const shared = await files.list({ contextId: "workspace-uuid", scope: "workspace" });
const bound = await files.list({ contextId: "workspace-uuid", bindingContextId: "context-uuid" });
```

**Malware scanning (memory-cloud v0.160.0+).** A deployment can scan
uploads for malware (off by default). Every file object then carries
`scan_status`, a plain string: `unscanned` (uploaded while scanning was
off; downloadable), `pending`, `clean`, `infected` or `error`; it is
absent on an older server. `kagura-memory files list` and `files upload`
print it when the server sends it, and print what they printed before when
it does not. With scanning off, the default, `scan_status` is the only
change, and only an `infected` file (one scanned while scanning was on) is
refused. With scanning on, `downloadUrl` answers two 409s, after the access
checks (a file the caller cannot read is still `KaguraNotFoundError`):

- `SCAN-001`, `KaguraFileScanPendingError`: the scan has not finished. Wait
  `retryAfter` seconds (the server's `Retry-After`, 30) and call again; the
  SDK does not retry. A file that was downloadable before can answer this
  again: when its stored object no longer matches the scanned version, the
  server sets it back to `pending` and scans it again.
- `SCAN-002`, `KaguraFileBlockedError`: the scan blocked the file
  (`scanStatus` `infected`, or `error` when the scanner could not check
  it); it cannot be downloaded. The server's gate is an allow-list, so any
  other state but `clean`, `unscanned` and `pending` is refused this way.

Both extend `KaguraConnectionError`, the class these 409s had before, and
keep the server's `code` and `details` (`{file_id, scan_status}`).
`kagura-memory files download-url` prints how long to wait, or that the file
is blocked, under the error. `upload` can return a file whose `scan_status`
is `pending`, a reserve dedup hit included (the duplicate is returned while
its scan runs); a duplicate the scan blocked is never returned, and that 409
is thrown as before (`KaguraConnectionError`, its message ending "an earlier
upload of this file was blocked by the malware scan"). With scanning on,
the largest file a reserve accepts is the scanner's stream limit when that
limit is below the server's per-file cap (both default to 100 MiB, so by
default nothing changes); a larger one gets the server's usual 422
`VAL-001`, its message ending "(the largest file the malware scan checks)".

```ts
import { KaguraFileBlockedError, KaguraFileScanPendingError } from "kagura-memory";

try {
  const url = await files.downloadUrl(fileId, { contextId: "workspace-uuid" });
} catch (e) {
  if (e instanceof KaguraFileScanPendingError) {
    console.log(`still scanning; retry in ${e.retryAfter ?? 30} s`);
  } else if (e instanceof KaguraFileBlockedError) {
    console.log(`blocked by the malware scan (${e.scanStatus})`);
  } else {
    throw e;
  }
}
```

Every id a client puts in a URL path (a `FilesClient` file id, a
`ResourceClient` resource id, `KaguraClient`'s context id for memory
stats, duplicates and the tags drill-down, a `WorkspaceClient` user id, a
`SecretClient` pubkey id) is percent-encoded as one segment, and an id
that is `.`, `..` or empty throws before anything is sent
(`fileId must be a file id, got "..": as a URL path segment it would
address a different endpoint`): encoding leaves those as they are, and
URL resolution would send the request elsewhere. The Python SDK sends
them as typed, but for a workspace user id, which it refuses too from
0.41.1
([#66](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/66)).
`createInvitation` refuses an `allowedContextIds` entry that is not a
UUID before sending anything (`allowedContextIds must be a UUID, got
'ctx-1'`), and sends each in canonical form, as the Python SDK does from
0.41.1; it and every workspace id take the spellings `uuid.UUID` takes.

## Zero-knowledge secrets

`SecretClient` is the fourth REST client, alongside Files, Resource and
Workspace. The server stores **only opaque ciphertext**: values are
encrypted to [age](https://age-encryption.org) recipients on your machine
and decrypted there, so a workspace admin — or the server operator — can
enumerate secret names and grants but never read a value.

```ts
import { SecretClient, KeyManager, decrypt } from "kagura-memory";

const secrets = SecretClient.fromMcpUrl();

// One-time: enroll this machine's age key and register the public half.
// `store` is yours to supply — see "Key custody is yours to wire" below.
const keys = new KeyManager({ store: myKeyStore });
const { recipient, fingerprint } = await keys.enroll();
await secrets.registerPubkey(recipient, "ci-runner");
// ...an owner approves it (verify `fingerprint` out of band first).

// Store a value, encrypted to every approved recipient.
const active = (await secrets.listPubkeys()).filter((p) => p.status === "active");
await secrets.putSecretForRecipients({
  name: "openai/api-key",
  plaintext: "sk-live-...",
  recipients: active,
});

// Read it back.
const { ciphertext } = await secrets.fetchSecret("openai/api-key");
const value = await decrypt(ciphertext, await keys.getIdentity());
```

Also: `listSecrets`, `revokeGrant`, `deleteSecret`, `verifyAudit`,
`approvePubkey` / `revokePubkey` / `listMyPubkeys`, and the low-level
`putSecret` when you want to build the grant lists yourself.

Names may contain `/` — `cloudflare/api-token` is addressable, and each
segment is percent-encoded so the separators stay structural. `deleteSecret`
rejects a name with an empty, `.`, or `..` segment rather than encoding it:
those are RFC 3986 *unreserved*, so encoding does not neutralize them and the
URL parser would resolve them away — `cloudflare/../openai` would have
deleted `openai`.

### The crypto package is opt-in

Encryption needs [`age-encryption`](https://www.npmjs.com/package/age-encryption)
(typage, by age's author — the counterpart of the Rust `pyrage` binding the
Python SDK uses). It is an **optional peer dependency**, so a plain
`npm install kagura-memory` still pulls in nothing:

```bash
npm install age-encryption
```

Everything except `putSecretForRecipients`, `encrypt`, `decrypt`,
`generateKeypair` and `recipientFromIdentity` works without it —
including the whole REST surface, `fingerprint()`, and the armor codec. Call
one of those without the package and you get a `KaguraCryptoError` naming
the install command, not a module-resolution stack trace.

> **Node version.** `age-encryption`'s `@noble/*` dependencies declare
> `engines.node: ">= 20.19.0"`, below this SDK's 22.12.0 floor, so the install
> is clean on every supported Node, `engine-strict=true` included.
> Encryption and keygen take their randomness from the `globalThis.crypto`
> WebCrypto global, which Node has provided since 19; the SDK no longer
> installs `node:crypto`'s `webcrypto` there itself, as 0.14.x did for
> Node 18.

Recipients are X25519-only. `age1pq1…` (post-quantum) and plugin
recipients are rejected even though `age-encryption` would accept them,
because `pyrage` cannot read them and the Python CLI has to be able to
decrypt whatever this SDK writes.

### Key custody is yours to wire

Whoever holds the age private key can decrypt every ciphertext ever shared
with the matching recipient, so `KeyManager` takes a `KeyStore` and this SDK
ships **no default backend**:

```ts
interface KeyStore {
  get(name: string): Promise<string | null>;
  set(name: string, value: string): Promise<void>;
  delete(name: string): Promise<void>;
}
```

The Python SDK defaults to the OS keychain via `keyring`. Node has no
stdlib equivalent, and every option is a native module — so a default here
would mean either a native runtime dependency or a plaintext file, and
Python explicitly refuses the latter. Asking you for a store keeps the
fail-closed property with no insecure fallback to land in by accident.
Back it with `keytar`/libsecret in an app, or with the ambient secret
manager in CI. Keys are stored under `identity:{profile}`, the same names
Python uses, so a shared backend interoperates.

## Relationship to the Python SDK

This package ports the Python SDK's core (client, auth, REST clients,
models, the zero-knowledge secret client) and, since 0.8.0, its `kagura`
CLI as `kagura-memory`: 23 of the 24 top-level commands of the Python CLI
0.44.0, counting the `contexts` alias. Only `kagura ingest` is not ported
(below); [Command line](#command-line) lists where the two CLIs still
differ.

The parity target is the Python SDK and CLI **0.44.0**, checked against
memory-cloud up to **v0.231.0**.

**SDK ↔ memory-cloud compatibility.**
[`docs/compatibility.md`](docs/compatibility.md) records, for each release
of this package, the memory-cloud release it needs and the newest one it
was checked against, with the floor of every method, option and flag
newer than `MIN_SERVER_VERSION` (0.75.0, advisory). A newer option sent to
an older server is ignored there before v0.82.0 and refused with
`invalid_argument` from v0.82.0, so the floor is where to look when an
option seems to do nothing or is refused. The Python SDK keeps the same
record in its own
[`docs/compatibility.md`](https://github.com/kagura-ai/kagura-memory-python-sdk/blob/main/docs/compatibility.md).

One thing is deliberately not ported, because it would cost the
zero-dependency promise:

- **The document-ingestion pipeline** (`FileIngestor`, `kagura ingest`),
  which needs text extraction from PDF, Office, EPUB and audio plus LLM
  providers.

(`KaguraAgent` and `kagura process` were removed from the Python SDK in
v0.37.0 — the actor role lives in the
[kagura-agent](https://pypi.org/project/kagura-agent/) package, so neither
will be ported here.)

Use the Python SDK for those. Both SDKs share the same credential files
and server APIs, so they interoperate — with one exception, noted above:
age private keys are custodied differently and are **not** readable across
the two. See
[`docs/design/2026-07-05-typescript-port-design.md`](docs/design/2026-07-05-typescript-port-design.md)
for the original scope decisions.

**Reading responses.** The SDK reads each field of a response as the
Python SDK's pydantic model reads it in lax mode, with pydantic's
messages ([#66](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/66),
[#69](https://github.com/kagura-ai/kagura-memory-typescript-sdk/issues/69)):
an int field takes `"0-1"` (-1) and `"0__7"` and refuses a digit run past
4,300 characters, a float field follows pydantic's `str_as_float` rather
than Python's `float()`, and a string holding a lone surrogate is refused
in any field but a `str`. Three limits of JavaScript numbers remain. An
int field of a typed result (`recallSeries`' `count`, the guardrail caps,
a member key's or invitation's `id` when it is an integer — memory-cloud
v0.89.0+ sends an `akey_…` / `winv_…` string, which stays the string, as
does a numeric string such as `"7"`) holds a `number`, so a value
past 2^53 is the nearest double and one of 2^1024 or more (309 digits) is
`Infinity`, where Python keeps the exact int; widening those types would
break callers. The other two hold only where a body is read with
`JSON.parse`, which cannot tell `1e20` from `100000000000000000000` or
`9223372036854775807` from 2^63: the text of an MCP tool result
(`recallSeries`' `count`, a bucket's `count`,
`ResourceClient.setupResource`'s `token_id`). Every REST reader
(`ResourceClient`, `FilesClient`, `MemoryClient`, `WorkspaceClient`,
`KaguraClient`'s REST methods, so the `resource` and `files` dumps too)
keeps the literal and agrees with pydantic. In a tool result, an int
field sent a whole float literal of 2^63 or more (`1e20`,
`9223372036854775808.0`) reads it as that double, where pydantic refuses
it with `Unable to parse input string as an integer, exceeded maximum
size` and accepts the int literal exactly. And a bool field sent the JSON number
9223372036854775807 or -9223372036854775808 would read it as the double
+/-2^63 and say `Input should be a valid boolean`, where pydantic says
`…, unable to interpret input`; no MCP tool result has a bool field
today, so this is the coercer's limit rather than any field's.

**The MCP envelope.** A JSON-RPC or tool error is rendered as the Python
SDK renders it, with Python's `str()` of whatever the server sent
(`MCP error: {'code': -32603}`, `t failed (None): …`), and a `null`
JSON-RPC body reads as no result. Three differences remain. A JSON-RPC
`error` that is no object (`{"error": "boom"}`, `null`, `[1]`) reads
`MCP error: boom` (`None`, `[1]`), where the Python SDK stops with an
`AttributeError`; likewise a JSON-RPC body that is no object (`5`, `"x"`,
`[1]`, an empty body) and a `result` that is no object read as no result
(`{}`), where the Python SDK stops with a `TypeError`, an
`AttributeError` or a raw `JSONDecodeError`: Python has no words to port
there. A number literal in a code or message is rendered from the
JavaScript number (`1.0` reads `1`, `1e2` `100`, `-0.0` `0`, an int past
2^53 its nearest double) and an object's integer-like keys print first,
where Python prints the literal and keeps the key order: the JSON-RPC
body and the tool text are read with `JSON.parse`. And
`KaguraPartialRollbackError.summary` is the `rollback_summary` as it
arrived, once checked against Python's `RollbackSummary` (an
`edges_deleted` of `"6"` stays the string, an unknown key stays), where
Python's model holds `6` and drops the key; `rollbackSleepRun`'s success
result is returned the same way.

**Hand-edited credentials.** A profile in `~/.kagura/credentials.json`
whose `access_token` is no string, or whose `refresh_token` is `null`, is
read as the Python SDK reads it: the token is sent as Python's `str()` of
it (`Bearer 123`) and a falsy refresh token means none. The file is read
as Python's `json.loads` reads it, so a number literal in a token is
rendered as Python renders it (`1.0` sends `Bearer 1.0`, `1e16` `Bearer
1e+16`, an int past 2^53 exactly, `NaN` `Bearer nan`, which is also a
truthy refresh token) and an object token keeps its key order. When this
SDK rewrites the file (a refresh, `auth
use`), it writes those two tokens as strings (`"123"`, `""`) where Python
writes them back as they were; both SDKs read either form the same way,
so after a rewrite of a number token Python sends the rendered string too.
Two more differences are on the Python side of such a file: the Python
CLI's own `auth status` stops with a `TypeError` on a number token (its
`_redact_token` takes the token's `len`), where `kagura-memory auth
status` prints the profile; and `auth token` on a profile whose
`access_token` is `null` prints an empty line there (`click.echo(None)`)
and `None` here, the token being rendered when the file is read, while
the header is `Bearer None` in both.

## Development

```bash
npm install
npm test           # vitest
npm run typecheck  # tsc --noEmit
npm run build      # tsup → dist/ (ESM + CJS + d.ts)
```

`prepublishOnly` runs all three.

## License

MIT
