/**
 * Which URL each credential the CLI uses is sent to — one place for the
 * rule every command follows.
 *
 * A credential goes only to a URL from its own source, or to one the user
 * typed for this call:
 *
 * | credential                   | URL                                                     |
 * | ---------------------------- | ------------------------------------------------------- |
 * | a typed `--api-key`          | `--mcp-url`, else the default                           |
 * | `KAGURA_API_KEY`             | `--mcp-url`, else `KAGURA_MCP_URL`, else the default    |
 * | an OAuth profile             | `--mcp-url` / `--server`, else the profile's stored URL |
 * | a `.kagura.json` `api_key`   | that same file's `mcp_url`, else the default            |
 *
 * A `.kagura.json` is found in the current directory first, so a directory
 * the user did not write (a cloned repository) can supply one. Its
 * `mcp_url` therefore never decides where a key or token from anywhere
 * else is sent; a blank `api_key` in it is no key, and leaves its
 * `mcp_url` unused too. What the CLI read from the file and forwards is
 * not "typed": only flags are. `KAGURA_MCP_URL` goes with `KAGURA_API_KEY`
 * only. Which credential wins is unchanged.
 *
 * When the file's `mcp_url` is passed over and differs from the URL used,
 * the CLI says so once on stderr ({@link noteUnusedConfigUrl}), never
 * printing the key; stdout stays parseable.
 */

import { DEFAULT_MCP_URL, configCredential } from "../auth/resolve.js";
import type { ResolvedAuth } from "../auth/types.js";
import type { KaguraClientOptions } from "../client.js";
import { configFileLabel, type KaguraConfig } from "../config.js";
import { showUrl, type ShownUrl } from "./shownUrl.js";

/**
 * Where a credential the CLI handles itself came from — {@link urlFor}'s
 * input. `flag`: a typed `--api-key`; `env`: `KAGURA_API_KEY` (or the
 * variable a harness entry reads it from); `oauth`: an OAuth profile;
 * `config`: a `.kagura.json` `api_key`.
 */
export type CredentialOrigin = "flag" | "env" | "oauth" | "config";

/** The URL sources {@link urlFor} may pick from; each absent or blank one is skipped. */
export interface UrlSources {
  /** A typed `--mcp-url` / `--server`. */
  flag?: string | null | undefined;
  /** `KAGURA_MCP_URL`. */
  env?: string | null | undefined;
  /** The `mcp_url` of the `.kagura.json` the key came from. */
  file?: string | null | undefined;
  /** The OAuth profile's stored MCP URL. */
  profile?: string | null | undefined;
}

/** The URL a credential of `origin` is sent to, by the rule above. */
export function urlFor(origin: CredentialOrigin, urls: UrlSources): string {
  const pick = (...values: (string | null | undefined)[]): string | undefined =>
    values.find((v): v is string => typeof v === "string" && v !== "");
  switch (origin) {
    case "flag":
      return pick(urls.flag) ?? DEFAULT_MCP_URL;
    case "env":
      return pick(urls.flag, urls.env) ?? DEFAULT_MCP_URL;
    case "oauth":
      return pick(urls.flag, urls.profile) ?? DEFAULT_MCP_URL;
    case "config":
      return pick(urls.flag, urls.file) ?? DEFAULT_MCP_URL;
  }
}

/**
 * The MCP-client options a loaded config lends: a file's own `api_key`
 * together with that file's `mcp_url`, or nothing.
 *
 * Nothing means the client resolves the chain itself and pairs each
 * credential with its own URL (`KAGURA_API_KEY`: `KAGURA_MCP_URL` or the
 * default; an OAuth profile: its stored URL). Forwarding the file's
 * `mcp_url` on its own would send that other credential to it.
 */
export function mcpClientOptions(config: KaguraConfig): KaguraClientOptions {
  const own = configCredential(config);
  if (own === null) return {};
  // Python: `api_key=config.get("api_key") or None`, read here as the
  // resolver reads it: a blank value is omitted, not forwarded.
  return own.mcpUrl === null
    ? { apiKey: own.apiKey }
    : { apiKey: own.apiKey, mcpUrl: own.mcpUrl };
}

/** A config's `mcp_url`, when a file (not the environment) set one. */
export function configMcpUrl(
  config: KaguraConfig | null | undefined,
): string | null {
  if (
    config === null ||
    config === undefined ||
    configFileLabel(config) === null
  )
    return null;
  const url = config.mcp_url;
  return typeof url === "string" && url.trim() ? url : null;
}

/** Two MCP URLs compared as the clients use them: trimmed, trailing slashes dropped. */
export function sameUrl(a: string, b: string): boolean {
  const norm = (u: string) => u.trim().replace(/\/+$/, "");
  return norm(a) === norm(b);
}

/**
 * How to point each kind of credential at the server a file's `mcp_url`
 * names. The URL is quoted for copying only when it is shown whole
 * ({@link showUrl}); otherwise the remedy names "that server's URL".
 */
function remedy(origin: CredentialOrigin, url: ShownUrl, label: string): string {
  switch (origin) {
    case "env":
      return url.pasteable
        ? `set KAGURA_MCP_URL=${url.text} to send KAGURA_API_KEY there, or put that server's api_key in ${label}`
        : `set KAGURA_MCP_URL to that server's URL to send KAGURA_API_KEY there, or put that server's api_key in ${label}`;
    case "oauth":
      return url.pasteable
        ? `log a profile in there (kagura-memory auth login --server ${url.text} --profile <name>) and select it, ` +
            `or put that server's api_key in ${label}`
        : "log a profile in there (kagura-memory auth login --server with that server's URL) and select it, " +
            `or put that server's api_key in ${label}`;
    case "flag":
      return url.pasteable
        ? `pass --mcp-url ${url.text} to send --api-key there`
        : "pass --mcp-url with that server's URL to send --api-key there";
    case "config":
      return `put that server's api_key in ${label}`;
  }
}

/** What each credential is called in the notice. */
const NAMED: Record<CredentialOrigin, string> = {
  flag: "--api-key",
  env: "KAGURA_API_KEY",
  oauth: "the OAuth profile",
  config: "the api_key",
};

/** The {@link CredentialOrigin} of a resolved credential. */
export function originOf(auth: ResolvedAuth): CredentialOrigin {
  if (auth.kind === "oauth") return "oauth";
  return auth.source === "env"
    ? "env"
    : auth.source === "config"
      ? "config"
      : "flag";
}

/**
 * The one-line notice for a `.kagura.json` `mcp_url` passed over for a
 * credential from another source, or `null` when there is nothing to say:
 * no file URL, the credential is that file's own, or the URL used is the
 * same one. Names the URLs and where the credential came from, never the
 * credential. The file's URL is rendered by {@link showUrl}; the
 * comparison uses it as read.
 */
export function unusedConfigUrlNotice(
  label: string,
  fileUrl: string | null,
  origin: CredentialOrigin,
  usedUrl: string,
): string | null {
  if (fileUrl === null || origin === "config" || sameUrl(fileUrl, usedUrl))
    return null;
  const shown = showUrl(fileUrl);
  return (
    `Note: the mcp_url in ${label} (${shown.text}) was not used: it goes only with an api_key in that same ` +
    `file, and ${NAMED[origin]} was sent to ${usedUrl.trim().replace(/\/+$/, "")}. ` +
    `To use that server, ${remedy(origin, shown, label)}.`
  );
}

/**
 * The one-line notice for `KAGURA_MCP_URL` passed over for a credential
 * it does not go with (a typed `--api-key`, or a `.kagura.json` `api_key`),
 * or `null` when it is unset or equals the URL used. `credential` names
 * the credential, never its value.
 */
export function unusedEnvUrlNotice(
  envUrl: string | null | undefined,
  credential: string,
  usedUrl: string,
): string | null {
  if (!envUrl || !envUrl.trim() || sameUrl(envUrl, usedUrl)) return null;
  return (
    `Note: KAGURA_MCP_URL (${envUrl}) was not used: it goes only with KAGURA_API_KEY, and ${credential} ` +
    `goes to ${usedUrl.trim().replace(/\/+$/, "")}. To use that server, pass --mcp-url ${envUrl}.`
  );
}

/**
 * The notice for a harness setup (codex, hermes, openclaw) whose entry
 * does not take a `.kagura.json` `mcp_url`: the entry reads its key from
 * the variable `keyEnv` (or, with `keyEnv` null, signs in itself), so its
 * URL is `--mcp-url`, else `KAGURA_MCP_URL`, else the default. `null`
 * when the file has no `mcp_url` or it equals the entry's URL. The file's
 * URL is rendered by {@link showUrl}.
 */
export function harnessUnusedUrlNotice(
  label: string,
  fileUrl: string | null,
  keyEnv: string | null,
  entryUrl: string,
): string | null {
  if (fileUrl === null || sameUrl(fileUrl, entryUrl)) return null;
  const reads = keyEnv === null ? "signs in itself" : `sends $${keyEnv}`;
  const shown = showUrl(fileUrl);
  return (
    `Note: the mcp_url in ${label} (${shown.text}) is not the entry's URL: the entry ${reads}, so its URL ` +
    `is --mcp-url, else KAGURA_MCP_URL, else the default, here ${entryUrl.trim().replace(/\/+$/, "")}. ` +
    (shown.pasteable
      ? `To use that server, pass --mcp-url ${shown.text} or set KAGURA_MCP_URL to it.`
      : "To use that server, pass its URL with --mcp-url or set KAGURA_MCP_URL to it.")
  );
}

/** Notices already printed, per command run (its deps object), so each prints once. */
const PRINTED = new WeakMap<object, Set<string>>();

/**
 * Print {@link unusedConfigUrlNotice} for `config` and the credential the
 * command resolved, at most once per run, on stderr.
 */
export function noteUnusedConfigUrl(
  deps: { writeError: (line: string) => void },
  config: KaguraConfig | null | undefined,
  auth: ResolvedAuth,
): void {
  const fileUrl = configMcpUrl(config);
  if (fileUrl === null) return;
  // A file credential resolved from a pre-loaded config is that file's own.
  printOnce(
    deps,
    unusedConfigUrlNotice(
      configFileLabel(config!) ?? ".kagura.json",
      fileUrl,
      originOf(auth),
      auth.mcpUrl,
    ),
  );
}

/** Write `notice` on stderr unless it is null or this run already printed it. */
export function printOnce(
  deps: { writeError: (line: string) => void },
  notice: string | null,
): void {
  if (notice === null) return;
  let seen = PRINTED.get(deps);
  if (seen === undefined) {
    seen = new Set();
    PRINTED.set(deps, seen);
  }
  if (seen.has(notice)) return;
  seen.add(notice);
  deps.writeError(notice);
}
