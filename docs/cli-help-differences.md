# CLI help differences from Python 0.44.0

This is the complete remaining help audit for #111 at an explicit 80-column
width, with Click 8.3.3 and the Python SDK's secret extra installed.
The executable name is substituted **before** Click wraps prose; the raw
Python output is retained alongside it in [the oracle](../test/cli/pythonHelp044.json).

The shared column layout, prose wrapping, range annotations, required markers,
and Usage/Try framing now follow Click. The entries below retain existing
TypeScript command descriptions, aliases, defaults' wording, separate positive
and negative switch rows, or SDK-specific feature surfaces. No claim of byte
identity is made for these entries. Each supported exception's **complete exact
output** is fixed in [the exception fixture](../test/cli/typescriptHelp111.json);
all other supported Python pages are compared directly to the Python oracle.
The audit test also checks that no registered command escapes this comparison.

| Command | Remaining difference |
| --- | --- |
| `(root)` | subcommand list or summaries. |
| `auth` | Usage/description wording; subcommand list or summaries. |
| `auth list` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--json`. |
| `auth login` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--server URL`, `--server TEXT`. |
| `auth logout` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--all`, `-y, --yes`. |
| `auth refresh` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--no-browser`. |
| `auth revoke-key` | Usage/description wording. |
| `auth status` | Usage/description wording. |
| `auth token` | Usage/description wording. |
| `bootstrap` | option text, metavar, default wording, or switch grouping: `--notices off` (python-sdk#349, #181). |
| `changes` | Usage/description wording, and option text: `--kinds TEXT` names `restored` outside `--session-id` / `--by-me` (memory-cloud#3216, #181); `SINCE` and `--until TEXT` name the `'<N>d'` form (memory-cloud#3246). |
| `context list` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--workspace-id TEXT` (#154). |
| `context search-config` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--fusion [auto\|rrf\|weighted]` (#154), `--user-facts-lane`, `--no-user-facts-lane` (memory-cloud#3014), `--user-fact-mark [auto\|off]` (memory-cloud#3095, #166), `--rerank`, `--no-rerank`, `--content-chunks`, `--no-content-chunks`, `--rerank / --no-rerank`, `--content-chunks / --no-content-chunks`; `--llm-selector / --no-llm-selector` removed (memory-cloud#3077, #162). |
| `context update` | option text, metavar, default wording, or switch grouping: `--lock`, `--unlock`, `--lock / --unlock`. |
| `edge create` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--type TEXT`, `--weight FLOAT`, `--confidence FLOAT`. |
| `edge list` | option text, metavar, default wording, or switch grouping: `--min-weight FLOAT`. |
| `edge update` | Usage/description wording. |
| `explore` | option text, metavar, default wording, or switch grouping: `-d, --depth INTEGER`, `-w, --min-weight FLOAT`. |
| `files list` | option text, metavar, default wording, or switch grouping: `--scope [all\|workspace]`, `--binding-context-id TEXT`. |
| `files upload` | Usage/description wording. |
| `forget` | Usage/description wording: the first paragraph names `kagura-memory restore MEMORY_ID` (memory-cloud#3216, #181). |
| `guardrails digest` | option text, metavar, default wording, or switch grouping: `--profile TEXT`. |
| `ingest` | Python's optional URL/local-file ingest command is not implemented in this SDK; it is absent from the root list. |
| `list` | option text, metavar, default wording, or switch grouping: `--order-by [updated_at\|created_at\|importance\|observed_at\|event_start]`, `--order-by [updated_at\|created_at\|importance\|observed_at]`; `--source-ref TEXT` added, with an example (memory-cloud#3346). |
| `measure` | subcommand list (`list` and `metrics`, memory-cloud#3344). |
| `measure list` | Not in Python 0.44.0 (memory-cloud v0.225.0, memory-cloud#3344); its complete output is fixed in the exception fixture. |
| `measure metrics` | Not in Python 0.44.0 (memory-cloud v0.225.0, memory-cloud#3344); its complete output is fixed in the exception fixture. |
| `recall` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--order [relevance\|date]` (memory-cloud#3004), `--semantic-weight FLOAT RANGE` / `--bm25-weight FLOAT RANGE` (memory-cloud#3149), `--verbosity [compact\|minimal\|full]` and `--max-chars INTEGER RANGE` `[2000<=x<=100000]` (memory-cloud#3155), `-k INTEGER`, `--rerank`, `--no-rerank`, `--rerank / --no-rerank`. |
| `remember` | option text, metavar, default wording, or switch grouping: `-t, --type TEXT`, `-i, --importance FLOAT`; `--observations TEXT` and `--idempotency-key TEXT` added, with an example (memory-cloud#3345). |
| `resource events` | Usage/description wording; option text, metavar, default wording, or switch grouping: `-l, --limit INTEGER RANGE`, `--op [upsert\|delete]`, `-V, --version INTEGER`, `--since TEXT`. |
| `resource import` | option text: `--mcp-url URL` added (where the typed `-k` key is sent). |
| `resource indexer-status` | Usage/description wording. |
| `resource ingest` | option text, metavar, default wording, or switch grouping: `-k, --api-key TEXT`, `--op [upsert\|delete]`, `-V, --version INTEGER`, `-p, --payload TEXT`; `--mcp-url URL` added (where the typed value is sent). |
| `resource ingest-batch` | Usage/description wording; option text, metavar, default wording, or switch grouping: `-k, --api-key TEXT`, `-f, --file FILENAME`; `--mcp-url URL` added (where the typed value is sent). |
| `resource setup` | option text, metavar, default wording, or switch grouping: `-s, --summary TEXT`, `-q, --quota INTEGER RANGE`. |
| `resource tokens` | subcommand list or summaries. |
| `resource tokens create` | Usage/description wording; option text, metavar, default wording, or switch grouping: `-r, --resource-id TEXT`, `-d, --description TEXT`, `-q, --quota INTEGER RANGE`, `-q, --quota INTEGER`. |
| `resource tokens list` | option text, metavar, default wording, or switch grouping: `-l, --limit INTEGER`. |
| `resource tokens revoke` | Usage/description wording. |
| `resource tokens update` | Usage/description wording; option text, metavar, default wording, or switch grouping: `-d, --description TEXT`, `-q, --quota INTEGER RANGE`, `-q, --quota INTEGER`. |
| `restore` | Not in Python 0.44.0 (memory-cloud v0.208.0, #181); its complete output is fixed in the exception fixture. |
| `secret` | Usage/description wording; subcommand list or summaries. |
| `secret delete` | Usage/description wording; option text, metavar, default wording, or switch grouping: `-y, --yes`. |
| `secret get` | option text, metavar, default wording, or switch grouping: `-o, --output FILE`, `--reveal`, `--version INTEGER`, `--profile TEXT`. |
| `secret grant` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--to PUBKEY_ID`, `--profile TEXT`, `--to TEXT`; `--mcp-url URL` added (where the typed value is sent). |
| `secret keygen` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--profile TEXT`, `--label TEXT`, `--no-register`, `--reveal`. |
| `secret pubkeys` | option text, metavar, default wording, or switch grouping: `--mine`. |
| `secret put` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--to PUBKEY_ID`, `--from-file PATH`, `--profile TEXT`, `--to TEXT`, `--from-file FILE`; `--mcp-url URL` added (where the typed value is sent). |
| `secret revoke` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--to PUBKEY_ID`, `--to TEXT`. |
| `secret rotate` | option text, metavar, default wording, or switch grouping: `--from-file PATH`, `--profile TEXT`, `--from-file FILE`; `--mcp-url URL` added (where the typed value is sent). |
| `setup claude` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--notices off` (#154), `--mcp-url URL`, `-c, --context-id TEXT`, `--profile TEXT`, `--project-dir DIR`, `-y, --non-interactive`, `--guardrails off\|CONTEXT_ID`, `--tool-profile NAME`, `--scope [project\|user]`, `--context CONTEXT_ID`, `--session-hook`, `--no-session-hook`, `--sync-hook`, `--no-sync-hook`, `--commands`, `--no-commands`, `--no-auto-context`, `--mcp-url TEXT`, `--context-id TEXT`, `--project-dir TEXT`, `--session-hook / --no-session-hook`, `--sync-hook / --no-sync-hook`, `--commands / --no-commands`. |
| `setup codex` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--notices off` (#154), `--profile TEXT`, `-c, --context-id TEXT`, `--guardrails off\|CONTEXT_ID`, `--tool-profile NAME`, `--add-tools NAME[,NAME...]`, `--url-form`, `--mcp-url URL`, `--api-key-env VAR`, `-y, --non-interactive`, `--api-key TEXT`, `--project-dir DIR`, `--context-id TEXT`, `--mcp-url TEXT`. |
| `setup hermes` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--notices off` (#154), `--profile TEXT`, `-c, --context-id TEXT`, `--tool-profile NAME`, `--add-tools NAME[,NAME...]`, `--agents-md [PATH]`, `--url-form`, `--mcp-url URL`, `--api-key-env VAR`, `-y, --non-interactive`, `--api-key TEXT`, `--project-dir DIR`, `--context-id TEXT`, `--mcp-url TEXT`. |
| `setup openclaw` | Usage/description wording; option text, metavar, default wording, or switch grouping: `--notices off` (#154), `--profile TEXT`, `-c, --context-id TEXT`, `--tool-profile NAME`, `--add-tools NAME[,NAME...]`, `--agents-md [PATH]`, `--url-form`, `--mcp-url URL`, `--api-key-env VAR`, `-y, --non-interactive`, `--api-key TEXT`, `--project-dir DIR`, `--context-id TEXT`, `--mcp-url TEXT`. |
| `sleep history` | option text, metavar, default wording, or switch grouping: `--limit INTEGER RANGE`. |
| `workspace` | Usage/description wording; subcommand list or summaries (`list`, #154). |
| `workspace invite revoke` | Usage/description wording. |
| `workspace list` | Not in Python 0.44.0 (the Python CLI 0.49.0's command, #154); its complete output is fixed in the exception fixture. |
| `workspace member add` | Usage/description wording. |

The `--tool-profile NAME` text of the four `setup` pages and the `--profile
TEXT` text of `guardrails digest` name the four tool views memory-cloud knows
from v0.158.0 (`full`, `core`, `google`, `microsoft`) and say that the
`google` / `microsoft` views refuse `describe_tools` and `guide` at
`tools/call` and preview no digest; Python 0.44.0 names `full` and `core`
only (#150).

The options and the command of memory-cloud 0.161.0 – 0.178.0 (#154) are
the Python CLI 0.48.0's and 0.49.0's, which the 0.44.0 oracle predates:
`setup … --notices off`, `context list --workspace-id`, `context
search-config --fusion` and `workspace list`, whose summary also changes the
`workspace` group's. The audit test lists `workspace list` as newer than the
oracle and checks its page against the exception fixture.

`context search-config --user-facts-lane / --no-user-facts-lane`
(memory-cloud v0.184.0, #3014) turn the context's user facts lane on or off,
also newer than the oracle; their help text and the `--user-facts-lane`
example are fixed in the exception fixture. From memory-cloud v0.189.0
(memory-cloud#3068, #161) the `--user-facts-lane` help says that the lane's
rows written by the caller can be of any type where the deployment marks
memories about the user, and the command description adds that the two switches then need the
context owner or a workspace owner/admin and that sending the stored value
is a no-op.

`context search-config --user-fact-mark [auto|off]` (memory-cloud v0.193.0,
#3095, #166) sets the context's user-fact mark; it is newer than the oracle,
and its help, the description paragraph about it and the
`--user-facts-lane --user-fact-mark off` example are fixed in the exception
fixture. The description now gives the `--user-facts-lane` owner rule a
paragraph of its own.

`context search-config --llm-selector / --no-llm-selector` are removed
(memory-cloud v0.192.0 removed the recall LLM selector, memory-cloud#3077,
#162): the page no longer lists them, the description no longer mentions the
selector, and the Python CLI 0.44.0's `--no-llm-selector` example is dropped;
the page is fixed in the exception fixture. Given, either is an unknown
option (exit 2), where the Python CLI 0.44.0 sends `llm_selector_enabled`.

`recall --order [relevance|date]` (memory-cloud v0.182.0, #3004) is the
Python CLI's option of the same name, also newer than the oracle; its help
text, the description sentence about it and the `--order date` example are
fixed in the exception fixture.

`recall --semantic-weight` / `--bm25-weight` (memory-cloud v0.200.0, #175)
are the Python CLI's options of the same names (python-sdk #367), newer than
the oracle; their help text, the description paragraph about them and the
example are fixed in the exception fixture.

`restore MEMORY_ID` (memory-cloud v0.208.0, memory-cloud#3216, #181) is
newer than the oracle: the audit test lists it as newer and checks its page
against the exception fixture, and the root page lists it. `forget`'s first
paragraph names it.

Output, not help: the Python CLI prints the newer optional reply fields as
`null` when the server did not send them, where this SDK leaves out what
the server did not send: `forget --ids` rows' `context_id` /
`context_name`, `forget`'s `help`, and a session rollback's `blocked`
(`rollbackSession`; this CLI has no session rollback command).

`bootstrap --notices off` (memory-cloud v0.161.0+, python-sdk#349, #181) puts
`?notices=off` on the MCP URL of that one call, whichever credential source
resolved it; the option is newer than the oracle, and the page is fixed in the
exception fixture.

`changes`' description and `--kinds` help name the `restored` kind, which
memory-cloud v0.208.0 (#3216) lists outside `--session-id` / `--by-me` too;
the page is fixed in the exception fixture. From memory-cloud v0.212.0
(memory-cloud#3246) the description and `--until` also name `'<N>d'` (N days
back), with the `changes 7d` example.

The `--user-facts-lane` help of `context search-config` says two rows or the
context's row cap (memory-cloud v0.212.0, memory-cloud#3245), and the
`--notices off` help of `bootstrap` and the four `setup` pages says that it
leaves out Sleep's questions too (memory-cloud v0.213.0). These pages are
fixed in the exception fixture.

`recall --verbosity minimal` and recall's `--max-chars` from 2000
(memory-cloud v0.202.0, #178) are newer than the oracle: the `--verbosity`
choices and help, the `--max-chars` range and help, the description
paragraph about them and the `--verbosity minimal --max-chars 2000` example
are fixed in the exception fixture, and the audit test reads recall's
`--max-chars` range from its list of ranges newer than the oracle.

`measure metrics`, `measure list`, `remember`'s `--observations` /
`--idempotency-key` and `list`'s `--source-ref` (memory-cloud v0.225.0,
memory-cloud#3344 – #3346) are newer than the oracle: the audit test lists
the two commands as newer, and all five pages, the `measure` group's
included, are fixed in the exception fixture.

The `--tool-profile` help of the four `setup` pages gives the tool counts of
memory-cloud v0.231.0 (22 in `core`, 77 in all) and no longer says that the
server knows only four names. It also names the `write` profile
(memory-cloud v0.195.0+) and says that a URL with `strict=1` (memory-cloud
v0.229.0, memory-cloud#3363) refuses every unlisted tool. No command or
option is new in 0.32.0.

Input of the v0.225.0 options, not help, the same in both CLIs: a blank
`--cursor` of `measure metrics` and `measure list` is the first page; a blank
`--source-ref` of `list`, `measure metrics` and `measure list` is a usage
error (exit 2), and so is a `--tags` of the two `measure` commands that names
no tag (`""`, `" "`, `","`; on other commands it is still unset), a blank
`remember --observations` or `--idempotency-key`, and an entry of
`--observations` that is not a JSON object. Only the wording of the errors
differs.

In particular, setup describes the Node integration actually installed:
Python's hooks, slash commands and Python-process entry forms are not promised.
Authentication text names this SDK's MCP URL, credential refresh and proxy paths.
Secret text describes this package's locally installed encryption support.
The root retains its legacy aliases and usage epilog.
