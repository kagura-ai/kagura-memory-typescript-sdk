/**
 * `kagura-memory doctor` — diagnose setup, auth, MCP and connectivity.
 *
 * Structure is a port of `doctor.py`: a flat list of checks, each tagged
 * with a section and a status, rendered one per line as `STATUS message`,
 * or as JSON with `--json`. Exit is 1 if any check failed; warnings never
 * affect it.
 *
 * Two of Python's sections have no counterpart here and are reported as
 * such rather than faked: `llm` and `security` inspect litellm and the
 * provider API keys used by `KaguraAgent`, which this SDK does not ship.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import {
  defaultCredentialsPath,
  isExpired,
  loadCredentialsFile,
  profileNamed,
} from "../../auth/credentials.js";
import type { ResolvedAuth } from "../../auth/types.js";
import { MIN_SERVER_VERSION, warnBelowMinimum, type KaguraClient, type KaguraClientOptions } from "../../client.js";
import { isEnvFallbackConfig, jsonErrorWhere, type KaguraConfig } from "../../config.js";
import { excMessage, KaguraAuthError, KaguraConnectionError, KaguraResponseError } from "../../errors.js";
import { mcpUrlToolView, normalizeUrl, validateHttpsUrl } from "../../http.js";
import type { ServerInfo } from "../../models.js";
import { pyRepr } from "../../python.js";
import { meetsMinimum, requireVersion } from "../../versionCheck.js";
import { rejectExtraArgs, type Command, type CommandDeps } from "../command.js";
import { noteUnusedConfigUrl } from "../credentialUrl.js";
import { formatJson } from "../output.js";
import { hasShellSyntax, isPlainText, reportedUrl, showUrl } from "../shownUrl.js";
import type { FlagSpec } from "../parseArgs.js";
import type { CliDeps } from "../run.js";
import { shellQuote } from "./harnessConfig.js";
import {
  classifyMcpEntry,
  claudeJsonLabel,
  findClaudeEntries,
  holdsCredential,
  realProjectPath,
  unsetHeaderVars,
  type ClaudeScope,
} from "./setup.js";

type Status = "pass" | "warn" | "fail" | "info";

interface DoctorCheck {
  section: string;
  status: Status;
  message: string;
  details?: Record<string, unknown>;
}

/** Whether the resolved URL is a `.kagura.json` mcp_url: that file's own api_key resolved. */
function urlFromFile(resolved: ResolvedAuth): boolean {
  return resolved.kind === "static" && resolved.source === "config";
}

/** Whether a decoded query value of `url` holds shell syntax; true for a URL that does not parse. */
function queryHasShellSyntax(url: string): boolean {
  try {
    return [...new URL(url.trim()).searchParams].some(([k, v]) => hasShellSyntax(k) || hasShellSyntax(v));
  } catch {
    return true;
  }
}

/** The URL as read behind {@link checkResolvedServer}'s insecure-URL warning, for checkMcp. */
const WARNED_URL = new WeakMap<DoctorCheck, string>();

/** The SDK's minimum as a triple, for `meetsMinimum`. */
const MIN_SERVER_VERSION_TRIPLE = requireVersion(MIN_SERVER_VERSION, "MIN_SERVER_VERSION");

/** Python's `_STATUS_ORDER`; a section takes its worst check's status. */
const STATUS_ORDER: Record<Status, number> = { fail: 3, warn: 2, pass: 1, info: 0 };

const PROFILE: FlagSpec = { name: "profile", type: "value", help: "OAuth profile to inspect" };
const JSON_FLAG: FlagSpec = { name: "json", type: "switch", help: "Emit machine-readable JSON" };

function checkAuth(deps: CommandDeps, profile: string | undefined): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const credsPath = defaultCredentialsPath();
  const envKey = process.env.KAGURA_API_KEY;
  const envKeySet = envKey !== undefined && envKey.trim() !== "";
  // Python's `profile or os.getenv("KAGURA_PROFILE") or None`: an empty
  // --profile falls back like an absent one.
  const envProfile = process.env.KAGURA_PROFILE || undefined;
  const selected = profile || envProfile;

  if (!fs.existsSync(credsPath)) {
    checks.push({
      section: "auth",
      status: "warn",
      message: `no credentials file at ${credsPath}; run: kagura-memory auth login`,
    });
  } else {
    let file;
    try {
      file = loadCredentialsFile(credsPath);
    } catch (e) {
      checks.push({
        section: "auth",
        status: "fail",
        message: `credentials file is unreadable: ${e instanceof Error ? e.message : String(e)}`,
      });
      file = undefined;
    }
    if (file !== undefined) {
      const names = Object.keys(file.profiles);
      if (names.length === 0) {
        checks.push({ section: "auth", status: "warn", message: "credentials file has no profiles" });
      } else {
        const target = selected ?? file.defaultProfile;
        const creds = profileNamed(file, target);
        if (creds === undefined) {
          // Python resolves KAGURA_API_KEY before any profile, so a missing
          // one is no failure then; a selected one (--profile,
          // KAGURA_PROFILE) that is missing fails the resolution, which
          // checkServer reports in Python's words (`Authentication could
          // not be resolved: Profile 'x' … not found`), the one FAIL line
          // Python 0.42.0 prints. Only a default_profile the file itself
          // names and lacks is reported here.
          if (!envKeySet && selected === undefined) {
            checks.push({
              section: "auth",
              status: "fail",
              message: `no profile named '${target}'; available: ${names.sort().join(", ")}`,
            });
          }
        } else if (!isExpired(creds)) {
          checks.push({
            section: "auth",
            status: "pass",
            message: `profile '${target}' is active until ${creds.expiresAt.toISOString()}`,
            details: { workspace: creds.workspaceName || creds.workspaceId || null },
          });
        } else if (creds.refreshToken) {
          checks.push({
            section: "auth",
            status: "warn",
            message: `profile '${target}' has expired but can refresh`,
          });
        } else if (!envKeySet) {
          // With KAGURA_API_KEY set the profile is not used, so its state
          // is no failure: Python 0.42.0 prints only `WARN OAuth profile is
          // shadowed by KAGURA_API_KEY` (the precedence warning below).
          checks.push({
            section: "auth",
            status: "fail",
            message: `profile '${target}' has expired and has no refresh token; run: kagura-memory auth login`,
          });
        }
        if (names.length > 1 && selected === undefined) {
          // The SDK warns about this at construction time too; saying it
          // here is what makes "why did it write to the wrong workspace"
          // answerable before the fact.
          checks.push({
            section: "auth",
            status: "warn",
            message: `${names.length} profiles configured and none selected; the default '${file.defaultProfile}' is implicit`,
          });
        }
      }
    }
  }

  if (envKeySet) {
    // The env var beats every OAuth profile, which surprises people who
    // just ran `auth login` and still reach the wrong workspace.
    checks.push({
      section: "auth",
      status: "warn",
      message: "KAGURA_API_KEY is set and takes precedence over any OAuth profile",
    });
  }

  // Python's `_configured_api_key` reads the file alone: a config built
  // from the environment (no `.kagura.json`) carries KAGURA_API_KEY, which
  // is the env key already reported, not a key any file carries.
  const config = safeConfig(deps);
  const fromFile = config !== null && !isEnvFallbackConfig(config as unknown as KaguraConfig);
  if (fromFile && typeof config.api_key === "string" && config.api_key.trim()) {
    checks.push({
      section: "auth",
      status: "info",
      message: ".kagura.json carries an api_key (used only when no env key and no profile resolve)",
    });
  }
  return checks;
}

function safeConfig(deps: CommandDeps): Record<string, unknown> | null {
  try {
    return deps.loadConfig() as unknown as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * How to replace a legacy `type: "url"` entry, by the scope it is in —
 * Python's `_LEGACY_TYPE_FIX`. Setup writes project and user scope; a
 * local one must go first, or the re-run's shadow check refuses to write
 * under it.
 */
const LEGACY_TYPE_FIX: Record<ClaudeScope, string> = {
  project: "re-run `kagura-memory setup claude`",
  user: "re-run `kagura-memory setup claude --scope user`",
  local:
    "remove it (`claude mcp remove --scope local kagura-memory`), then re-run " +
    "`kagura-memory setup claude`",
};

/**
 * How to replace an entry outside project scope that holds the key, by
 * the scope it is in: setup writes a user-scope one that sends
 * ${KAGURA_MCP_API_KEY}, and writes no local-scope one.
 */
const CREDENTIAL_FIX: Record<Exclude<ClaudeScope, "project">, string> = {
  user:
    "re-run `kagura-memory setup claude --scope user` with KAGURA_MCP_API_KEY exported to replace it " +
    "with one that sends ${KAGURA_MCP_API_KEY}",
  local:
    "remove it (`claude mcp remove --scope local kagura-memory`), then re-run " +
    "`kagura-memory setup claude`",
};

/**
 * The `mcp` section: the file's `mcp_url`, `.mcp.json` and the entry
 * Claude Code uses. `warned` is the resolved MCP URL `checkServer` has
 * already warned about as Python's `_check_https` does (a warning, the
 * check skipped), or `null`: a verdict here on that same URL would fail
 * it for one cause, exit 1 where Python 0.42.0 exits 0.
 */
function checkMcp(deps: CliDeps, warned: string | null): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const config = safeConfig(deps);
  // A config built from the environment (no `.kagura.json`) carries
  // `KAGURA_MCP_URL` or the default, not a URL any file configured; that
  // is the resolved URL, `checkServer`'s to report.
  const envBuilt = config !== null && isEnvFallbackConfig(config as unknown as KaguraConfig);
  const url = !envBuilt && typeof config?.mcp_url === "string" ? config.mcp_url : "";
  if (envBuilt && process.env.KAGURA_MCP_URL) {
    // Named by checkServer's warning when insecure; nothing to add here.
  } else if (url) {
    // A plaintext MCP URL means the bearer token crosses the wire in the
    // clear; localhost is the one place that is a deliberate dev choice.
    // The clients' own check decides, so doctor fails exactly the plain
    // HTTP they refuse and passes HTTPS in any case (`HTTPS://`); a URL
    // that is not http(s) at all still fails.
    let refused = false;
    try {
      validateHttpsUrl(url);
    } catch {
      refused = true;
    }
    // The file's URL is judged and compared as read, and rendered in the
    // message by showUrl: the file may be one the user did not write.
    const shown = showUrl(url);
    if (!refused && /^https?:/i.test(normalizeUrl(url))) {
      checks.push({ section: "mcp", status: "pass", message: `mcp_url is ${shown}` });
    } else if (url === warned) {
      // The credential resolved from this file, so its URL is the one
      // checkServer warned about: Python's single WARN, exit 0. A file
      // URL that another source shadows (KAGURA_API_KEY, an OAuth
      // profile) is not reported there and still fails here, as `setup
      // claude` refuses it.
    } else {
      checks.push({
        section: "mcp",
        status: "fail",
        message: `mcp_url is not HTTPS: ${shown} — credentials would be sent in the clear`,
      });
    }
  } else {
    checks.push({ section: "mcp", status: "info", message: "no mcp_url configured; the default is used" });
  }

  const cwd = process.cwd();
  const mcpJson = path.join(cwd, ".mcp.json");
  const hasMcpJson = fs.existsSync(mcpJson);
  if (hasMcpJson) {
    let text: string | null = null;
    try {
      text = fs.readFileSync(mcpJson, "utf-8");
    } catch (e) {
      checks.push({
        section: "mcp",
        status: "fail",
        message: `.mcp.json cannot be read: ${e instanceof Error ? e.message : String(e)}`,
      });
    }
    if (text !== null) {
      try {
        JSON.parse(text);
      } catch (e) {
        // Python reads such a file as empty; Claude Code cannot load it
        // either, which is worth more than a missing entry. Where, never
        // what: the file can hold the key (see jsonErrorWhere).
        const where = jsonErrorWhere(e, text);
        checks.push({
          section: "mcp",
          status: "fail",
          message: `.mcp.json is not valid JSON${where ? ` (${where})` : ""}`,
        });
      }
    }
  }

  // Python's _check_mcp: the entry Claude Code uses (the strongest scope)
  // first, then every one it hides.
  const entries = findClaudeEntries(cwd);
  const used = entries[0];
  if (used === undefined) {
    checks.push(
      hasMcpJson
        ? { section: "mcp", status: "warn", message: "No usable kagura-memory entry found in .mcp.json" }
        : {
            section: "mcp",
            status: "info",
            message: `No kagura-memory MCP entry found (.mcp.json, ${claudeJsonLabel()})`,
          },
    );
    return checks;
  }
  // A fresh copy for each check: one object shared by two of them is not
  // a cycle, but it is still one object.
  const details = () => ({ scope: used.scope, source: used.source });
  const mode = classifyMcpEntry(used.config);
  if (mode === "absent") {
    checks.push({
      section: "mcp",
      status: "warn",
      message: `No usable kagura-memory entry found in ${used.source} (${used.scope} scope)`,
      details: details(),
    });
  } else {
    // Python warns about a static-token entry and points at `setup claude
    // --profile`, whose stdio proxy this package does not ship; here that
    // entry is the one `setup claude` writes at project scope, so it
    // passes. One elsewhere that holds the key gets the warning below.
    checks.push({
      section: "mcp",
      status: "pass",
      message: `MCP Mode: ${mode} (${used.scope} scope, ${used.source})`,
      details: details(),
    });
  }
  if (used.scope !== "project" && holdsCredential(used.config)) {
    // The key is stored in ~/.claude.json — as `setup claude --scope user`
    // wrote it before 0.11.0 — where the entry could send
    // ${KAGURA_MCP_API_KEY} instead.
    checks.push({
      section: "mcp",
      status: "warn",
      message:
        `The kagura-memory entry (${used.scope} scope, ${used.source}) holds an API key in that file; ` +
        CREDENTIAL_FIX[used.scope],
      details: details(),
    });
  }
  if (used.config.type === "url") {
    let fix = LEGACY_TYPE_FIX[used.scope];
    const mcpJsonDir = path.dirname(used.path);
    if (used.scope === "project" && mcpJsonDir !== realProjectPath(cwd)) {
      // A parent directory's .mcp.json: a re-run here would write a closer file.
      fix = `re-run \`kagura-memory setup claude --project-dir ${shellQuote(mcpJsonDir)}\``;
    }
    checks.push({
      section: "mcp",
      status: "warn",
      message:
        `The kagura-memory entry has type "url", which Claude Code does not accept; ` +
        `${fix} to write it as "http"`,
      details: details(),
    });
  }
  for (const name of unsetHeaderVars(used.config)) {
    // e.g. setup's user-scope entry, which sends ${KAGURA_MCP_API_KEY}.
    // Claude Code would send the reference as literal text.
    checks.push({
      section: "mcp",
      status: "warn",
      message:
        `The kagura-memory entry sends \${${name}} in a header, but ${name} is not set here: ` +
        "set it in the environment that starts Claude Code, or the server rejects the request",
      details: { ...details(), env: name },
    });
  }
  for (const hidden of entries.slice(1)) {
    checks.push({
      section: "mcp",
      status: "warn",
      message:
        `kagura-memory is also defined in ${hidden.scope} scope (${hidden.source}), ` +
        `but Claude Code uses the ${used.scope}-scope entry here`,
      details: { scope: hidden.scope, source: hidden.source },
    });
  }
  // A stdio entry is Python's (this bin writes none), and a missing proxy
  // is exactly what breaks it at launch. Python's pair of checks; its
  // "skipped" info line for every other entry is left out, as it would
  // follow every entry this bin writes and says nothing to act on.
  if (mode === "stdio") {
    checks.push(
      deps.which("kagura-mcp") !== null
        ? { section: "mcp", status: "pass", message: "kagura-mcp found on PATH" }
        : { section: "mcp", status: "fail", message: "kagura-mcp not found on PATH" },
    );
  }
  return checks;
}

async function checkExtras(): Promise<DoctorCheck[]> {
  try {
    await import("age-encryption");
    return [
      { section: "extras", status: "pass", message: "age-encryption is installed; `secret` commands are available" },
    ];
  } catch {
    return [
      {
        section: "extras",
        status: "info",
        message:
          "age-encryption is not installed; `secret` commands need it (npm install age-encryption)",
      },
    ];
  }
}

function checkKeyCustody(): DoctorCheck[] {
  const inline = process.env.KAGURA_AGE_IDENTITY?.trim();
  const file = process.env.KAGURA_AGE_IDENTITY_FILE?.trim();
  if (!inline && !file) {
    return [
      {
        section: "security",
        status: "info",
        message:
          "no age identity configured (KAGURA_AGE_IDENTITY / KAGURA_AGE_IDENTITY_FILE); secret decryption is unavailable",
      },
    ];
  }
  if (inline) {
    // The value lives in the process environment, which is visible to
    // anything that can read /proc or run `ps e` as the same user.
    return [
      {
        section: "security",
        status: "warn",
        message: "KAGURA_AGE_IDENTITY holds the private key in the environment; a file is safer",
      },
    ];
  }
  const checks: DoctorCheck[] = [];
  try {
    const stat = fs.statSync(file!);
    // Mode bits are meaningless on Windows, so only report where they are.
    if (os.platform() !== "win32" && (stat.mode & 0o077) !== 0) {
      checks.push({
        section: "security",
        status: "fail",
        message: `${file} is readable by others (mode ${(stat.mode & 0o777).toString(8)}); chmod 600 it`,
      });
    } else {
      checks.push({ section: "security", status: "pass", message: `age identity file present: ${file}` });
    }
  } catch {
    checks.push({ section: "security", status: "fail", message: `KAGURA_AGE_IDENTITY_FILE is unreadable: ${file}` });
  }
  return checks;
}

const KAGURA_KEY_PREFIX = "kagura_";

/**
 * Python's `_NOT_A_KAGURA_KEY_HINT`. memory-cloud v0.119.0+ (#1994) routes
 * a bearer by its shape: a `kagura_` value is looked up only among API
 * keys and any other value only among OAuth tokens, so an OAuth token
 * configured as the API key is a 401.
 */
const NOT_A_KAGURA_KEY_HINT =
  "This value does not look like a Kagura API key (kagura_…); the server routes bearer " +
  "tokens by shape, so an OAuth token passed as an API key is a 401.";

/**
 * Python's `_redact_token`: enough of a token's start and end to tell it
 * apart, never the whole of it. Counted in code points, as Python counts.
 */
function redactToken(token: string): string {
  const chars = Array.from(token);
  if (chars.length === 0) return "<empty>";
  if (chars.length <= 12) return "<redacted>";
  return `${chars.slice(0, 8).join("")}...${chars.slice(-4).join("")}`;
}

/**
 * Python's `_check_api_key_shape` warning for a static key without the
 * `kagura_` prefix, in its auth section: the server answers such a value
 * as an OAuth token, so every call is a 401, which the server check
 * cannot show (`/api/v1/system/info` takes no credential). Only the
 * redacted preview is printed. A key with the prefix gets no line here.
 */
function checkApiKeyShape(resolved: ResolvedAuth): DoctorCheck[] {
  if (resolved.kind !== "static" || resolved.apiKey.startsWith(KAGURA_KEY_PREFIX)) {
    return [];
  }
  const preview = redactToken(resolved.apiKey);
  return [
    {
      section: "auth",
      status: "warn",
      message: `Unusual API key shape: ${preview}. ${NOT_A_KAGURA_KEY_HINT}`,
      details: { source: resolved.source, preview },
    },
  ];
}

/**
 * memory-cloud lists the `core` profile for a URL without `?profile=` since
 * 0.93.0 (memory-cloud#1849); an older server lists every tool.
 */
const CORE_DEFAULT_SINCE = requireVersion("0.93.0", "CORE_DEFAULT_SINCE");
const NO_PROFILE = "(no ?profile=)";

/**
 * What the MCP URL's query asks `tools/list` for — Python's `_tool_view`,
 * read by {@link mcpUrlToolView} as memory-cloud reads it. `tools` is an
 * allowlist that replaces the profile and ignores `add_tools`. With no
 * `profile`, `version` (the server's, when known) decides the label:
 * `core (default)` from 0.93.0, else {@link NO_PROFILE}. A blank
 * `profile=` is not the default, and a `tools=` naming no tool is no
 * allowlist: the server fails `tools/list` for both, shown as `(empty)`.
 */
function toolView(mcpUrl: string, version: unknown): { tools: string } | { profile: string; add_tools?: string[] } {
  const asked = mcpUrlToolView(mcpUrl);
  if (asked.tools !== null) return { tools: asked.tools.join(",") || "(empty)" };
  const profile =
    asked.profile !== null
      ? asked.profile || "(empty)"
      : meetsMinimum(version, CORE_DEFAULT_SINCE)
        ? "core (default)"
        : NO_PROFILE;
  return asked.addTools.length > 0 ? { profile, add_tools: asked.addTools } : { profile };
}

/**
 * Python's `_check_tool_listing` (python-sdk#300): `tools/list` on the
 * client the server check opened — how many tools, and which view. It
 * reads the CLI's MCP URL, not a Claude Code entry's. A profile is a view,
 * not an authorization boundary: `tools/call` reaches an unlisted tool
 * too, so a short list never breaks a `KaguraClient` method (but on the
 * `google` / `microsoft` views, memory-cloud v0.158.0+, `describeTools` and
 * `guide` answer `unknown_tool`, and a URL with `strict=1`, v0.229.0+,
 * refuses every unlisted tool with `permission_denied`); it decides what an
 * MCP client following `tools/list` sees.
 *
 * Any failure fails the check, never doctor; a 401 for a static key
 * without the `kagura_` prefix gets the bearer-routing hint, the key
 * itself never shown.
 */
async function checkToolListing(
  client: Pick<KaguraClient, "getToolDefinitions">,
  resolved: ResolvedAuth,
  version: unknown,
): Promise<DoctorCheck[]> {
  const view = toolView(resolved.mcpUrl, version);
  let shown: string;
  if ("tools" in view) {
    shown = `tools allowlist ${view.tools}`;
  } else {
    shown = view.profile === NO_PROFILE ? "no ?profile=" : `profile ${view.profile}`;
    if (view.add_tools !== undefined) shown += ` + add_tools ${view.add_tools.join(", ")}`;
  }
  // The query is decoded, and the URL can be a .kagura.json mcp_url: a
  // view holding a character showUrl would not show is not quoted. For a
  // file's URL, `details` names the URL as reportedUrl does, and a view
  // with a query value holding shell syntax is neither quoted nor reported.
  const fromFile = urlFromFile(resolved);
  const viewRefused = fromFile && queryHasShellSyntax(resolved.mcpUrl);
  if (viewRefused || !isPlainText(shown.replace(/ /g, ""))) shown = "a URL query that is not plain text";
  const details: Record<string, unknown> = {
    mcp_url: fromFile ? reportedUrl(resolved.mcpUrl) : resolved.mcpUrl,
    ...(viewRefused ? {} : view),
  };
  let tools: unknown[];
  try {
    tools = await client.getToolDefinitions();
  } catch (e) {
    let message = `tools/list on the CLI's MCP URL failed (${shown}): ${excMessage(e)}`;
    if (e instanceof KaguraAuthError && resolved.kind === "static" && !resolved.apiKey.startsWith(KAGURA_KEY_PREFIX)) {
      message = `${message} ${NOT_A_KAGURA_KEY_HINT}`;
    }
    return [{ section: "tools", status: "fail", message, details }];
  }
  const count = tools.length;
  return [
    {
      section: "tools",
      status: "pass",
      message: `tools/list on the CLI's MCP URL: ${count} tool${count === 1 ? "" : "s"} (${shown})`,
      details: { ...details, tool_count: count },
    },
  ];
}

/** Python's message for an OAuth bearer the REST info route refuses. */
const OAUTH_VERSION_UNVERIFIED =
  "Could not verify server version over REST with an OAuth profile " +
  "(expected: REST validates API keys, not OAuth bearers; the MCP connection is unaffected).";

/** Python's pair for a credential that does not resolve: the auth failure, then the skipped check. */
function authUnresolved(e: KaguraAuthError): DoctorCheck[] {
  return [
    { section: "auth", status: "fail", message: `Authentication could not be resolved: ${excMessage(e)}` },
    { section: "server", status: "info", message: "Server connectivity check skipped because auth resolution failed" },
  ];
}

/**
 * Python 0.42.0's check for a 2xx `/system/info` body its `ServerInfo`
 * model refuses (python-sdk #277): the server answered, so not
 * "unreachable". The message names the fields and suggests the upgrade.
 */
function serverUnreadable(e: KaguraResponseError): DoctorCheck {
  return {
    section: "server",
    status: "fail",
    message: `Server answered, but the SDK could not read /api/v1/system/info: ${e.message}`,
  };
}

/**
 * Python's `_check_server`: `Server reachable`, then `Version: …` as
 * pass, fail or info by the shared `meetsMinimum` against the SDK's
 * {@link MIN_SERVER_VERSION} (python-sdk #280). The advisory on stderr is
 * `checkServerVersion`'s, from the same comparison, so the two cannot
 * disagree.
 *
 * The credential is resolved first, as Python's `run_doctor` resolves it
 * for a bare client: `KAGURA_API_KEY`, then the OAuth profile (`--profile`,
 * `KAGURA_PROFILE` or the default), then `.kagura.json`. A credential that
 * does not resolve fails the auth section, as Python's `_check_auth`
 * reports it, and skips this check, as Python's doctor has no client to
 * check with. A resolved MCP URL that is not HTTPS is Python's
 * `_check_https` warning, and the check is skipped rather than sending the
 * credential in the clear.
 *
 * The client reads the body through Python's `ServerInfo` model, as
 * Python's `get_server_info` does. One the model refuses fails as Python
 * 0.42.0's doctor fails it (python-sdk #277): the server answered, so it
 * is "could not read", not "unreachable".
 *
 * Any other failure (a 429) fails the check with its message, as Python's
 * doctor has done since 0.42.0.
 */
async function checkServer(deps: CommandDeps, profile: string | undefined): Promise<DoctorCheck[]> {
  // Python's run_doctor resolves as a bare client does (api_key=None,
  // mcp_url=None): KAGURA_API_KEY, then the OAuth profile (--profile,
  // KAGURA_PROFILE or the default), then .kagura.json. Forcing the config
  // file's key and URL checked a server the SDK does not use (#69).
  //
  // The config is loaded first, as Python's `run_doctor` calls
  // `load_config()` before anything else: a `.kagura.json` that does not
  // parse fails this check with the message naming it (Python stops with
  // that message). Substituting an empty config would resolve it as "No
  // credentials found", whose advice is to create the file that exists.
  let config: KaguraConfig;
  try {
    config = deps.loadConfig();
  } catch (e) {
    return [{ section: "server", status: "fail", message: excMessage(e) }];
  }
  let resolved: ResolvedAuth;
  try {
    resolved = deps.resolveAuth({ apiKey: null, mcpUrl: null, profile: profile ?? null, config });
  } catch (e) {
    if (e instanceof KaguraAuthError) return authUnresolved(e);
    return [{ section: "server", status: "fail", message: excMessage(e) }];
  }
  // A file mcp_url that goes with no credential here is named on stderr,
  // as every command names it; the report itself stays on stdout.
  noteUnusedConfigUrl(deps, config, resolved);
  // The auth-section line goes with the auth checks, wherever the server
  // check below stops.
  return [...checkApiKeyShape(resolved), ...(await checkResolvedServer(deps, profile, resolved))];
}

/** {@link checkServer} once the credential has resolved. */
async function checkResolvedServer(
  deps: CommandDeps,
  profile: string | undefined,
  resolved: ResolvedAuth,
): Promise<DoctorCheck[]> {
  // Python's _check_https: a plaintext URL is a warning, and the server is
  // not contacted with the credential in the clear.
  try {
    validateHttpsUrl(resolved.mcpUrl, "MCP URL");
  } catch (e) {
    // The message quotes the URL, which can be a .kagura.json mcp_url: a
    // file's URL is rendered by showUrl there, and `details` by
    // reportedUrl. The URL as read goes to checkMcp's comparison by
    // WARNED_URL.
    const fromFile = urlFromFile(resolved);
    const got = normalizeUrl(resolved.mcpUrl);
    const message = got === "" || !fromFile ? excMessage(e) : excMessage(e).split(got).join(showUrl(got));
    const warning: DoctorCheck = {
      section: "mcp",
      status: "warn",
      message,
      details: { mcp_url: fromFile ? reportedUrl(resolved.mcpUrl) : resolved.mcpUrl },
    };
    WARNED_URL.set(warning, resolved.mcpUrl);
    return [
      warning,
      { section: "server", status: "info", message: "Server connectivity check skipped because the MCP URL is insecure" },
    ];
  }

  const clientOptions: KaguraClientOptions = profile !== undefined ? { profile } : {};

  // Construction is inside the try because it validates the URL and can
  // throw — and a check whose job is to *report* a bad URL must not be the
  // thing that dies on one.
  let client;
  try {
    client = deps.makeClient(clientOptions);
  } catch (e) {
    if (e instanceof KaguraAuthError) return authUnresolved(e);
    return [{ section: "server", status: "fail", message: excMessage(e) }];
  }
  let info: ServerInfo;
  let meets: boolean | null;
  let listing: DoctorCheck[] = [];
  try {
    try {
      info = await client.getServerInfo();
    } catch (e) {
      if (e instanceof KaguraAuthError) {
        // An OAuth bearer reaches MCP where REST refuses it, so its tool view
        // is still checked, the server's version unknown.
        return resolved.kind === "oauth"
          ? [
              { section: "server", status: "info", message: OAUTH_VERSION_UNVERIFIED },
              ...(await checkToolListing(client, resolved, null)),
            ]
          : [{ section: "server", status: "fail", message: excMessage(e) }];
      }
      if (e instanceof KaguraConnectionError) {
        return [{ section: "server", status: "fail", message: `Server unreachable: ${excMessage(e)}` }];
      }
      if (e instanceof KaguraResponseError) return [serverUnreadable(e)];
      return [{ section: "server", status: "fail", message: excMessage(e) }];
    }
    meets = meetsMinimum(info.version, MIN_SERVER_VERSION_TRIPLE);
    // tools/list on the same client, before it closes (python-sdk#300),
    // unless the server is below the minimum. It never throws.
    if (meets !== false) listing = await checkToolListing(client, resolved, info.version);
  } finally {
    await client.close();
  }

  const version: unknown = info.version;
  warnBelowMinimum(version);

  const checks: DoctorCheck[] = [{ section: "server", status: "pass", message: "Server reachable" }];
  const shown = typeof version === "string" ? version : pyRepr(version);
  if (meets === null) {
    checks.push({ section: "server", status: "info", message: `Version: ${shown}`, details: { version } });
  } else if (!meets) {
    checks.push({
      section: "server",
      status: "fail",
      message: `Version: ${shown} is below minimum ${MIN_SERVER_VERSION}`,
      details: { version, minimum: MIN_SERVER_VERSION },
    });
  } else {
    checks.push({ section: "server", status: "pass", message: `Version: ${shown}`, details: { version } });
  }
  return [...checks, ...listing];
}

export const DOCTOR: Command = {
  summary: "Diagnose common setup, auth, MCP, and connectivity issues.",
  spec: { flags: [PROFILE, JSON_FLAG] },
  run: async (deps, args) => {
    rejectExtraArgs(args);
    // The server check resolves the credential; a failure to is reported
    // with the auth checks, where Python's `_check_auth` reports it.
    const server = await checkServer(deps, args.values.profile);
    // The only `mcp` check the server check makes is the insecure-URL
    // warning; checkMcp must not fail that URL a second time.
    const insecure = server.find((c) => c.section === "mcp");
    const warned = insecure === undefined ? undefined : WARNED_URL.get(insecure);
    const checks: DoctorCheck[] = [
      ...checkAuth(deps, args.values.profile),
      ...server.filter((c) => c.section === "auth"),
      ...checkMcp(deps as CliDeps, typeof warned === "string" ? warned : null),
      ...(await checkExtras()),
      ...checkKeyCustody(),
      {
        section: "llm",
        status: "info",
        message: "this SDK ships no LLM layer; `ingest` lives in the Python package",
      },
      ...server.filter((c) => c.section !== "auth"),
    ];

    // Section status is the worst of its checks.
    const sections: Record<string, Status> = {};
    for (const check of checks) {
      const current = sections[check.section];
      if (current === undefined || STATUS_ORDER[check.status] > STATUS_ORDER[current]) {
        sections[check.section] = check.status;
      }
    }
    const exitCode = checks.some((c) => c.status === "fail") ? 1 : 0;

    if (args.flags.has("json")) {
      // Python's to_dict() also spreads each section as a TOP-LEVEL key.
      // It reads like a bug, but a script written against the Python CLI
      // reads those keys, so the shape is reproduced rather than tidied.
      // Every check carries `details`, `{}` when it has none, as there.
      const rendered = checks.map(({ section, status, message, details }) => ({
        section,
        status,
        message,
        details: details ?? {},
      }));
      deps.write(formatJson({ sections, checks: rendered, exit_code: exitCode, ...sections }));
    } else {
      for (const check of checks) {
        deps.write(`${check.status.toUpperCase()} ${check.message}`);
      }
    }
    return exitCode;
  },
};
