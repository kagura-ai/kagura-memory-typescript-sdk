/**
 * Which URL each credential is sent to, for every way a client is built:
 * the pairing table of `src/cli/credentialUrl.ts`, checked cell by cell.
 *
 * Each cell sets up a credential source (an explicit key, KAGURA_API_KEY,
 * an OAuth profile, a `.kagura.json` api_key in the current directory or
 * the home directory, a blank one) and URL sources (a `.kagura.json`
 * mcp_url in either place, KAGURA_MCP_URL), builds the client the way one
 * path does (the library, an MCP command, a REST command, doctor, setup,
 * the MCP proxy) and records the first request at the transport: a
 * stubbed global fetch that answers nothing, so no request leaves the
 * process. The expected value comes from the rule, written out below:
 *
 * - explicit apiKey: explicit mcpUrl, else the default;
 * - KAGURA_API_KEY: explicit URL, else KAGURA_MCP_URL, else the default;
 * - OAuth profile: explicit URL, else the profile's stored URL;
 * - a `.kagura.json` api_key: that same file's mcp_url, else the default.
 *
 * A file mcp_url is never paired with another source's credential, and a
 * CLI path that passes one over says so in exactly one stderr line.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { PassThrough } from "node:stream";

import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import { emptyCredentialsFile, resetStateCache, saveCredentialsFile, setProfile } from "../src/auth/credentials.js";
import { DEFAULT_SCOPE } from "../src/auth/login.js";
import { resetProfileWarnings } from "../src/auth/resolve.js";
import { productionDeps } from "../src/cli/deps.js";
import { runCli, type CliDeps } from "../src/cli/run.js";
import { KaguraClient } from "../src/client.js";
import { runProxy } from "../src/mcp/run.js";
import { MemoryClient } from "../src/memoryClient.js";

const CTX = "00000000-0000-4000-8000-0000000000cc";
const ENV_KEY = "env-key-0123456789";
const CWD_KEY = "cwd-file-key-0123456789";
const HOME_KEY = "home-file-key-0123456789";
const EXPLICIT_KEY = "explicit-key-0123456789";

const CREDENTIAL: Record<string, string> = {
  [`Bearer ${ENV_KEY}`]: "KAGURA_API_KEY",
  [`Bearer ${CWD_KEY}`]: "cwd .kagura.json api_key",
  [`Bearer ${HOME_KEY}`]: "home .kagura.json api_key",
  "Bearer at-profile": "OAuth profile token",
  [`Bearer ${EXPLICIT_KEY}`]: "explicit apiKey",
};
const DESTINATION: Record<string, string> = {
  "cwd-file.test": "cwd .kagura.json mcp_url",
  "home-file.test": "home .kagura.json mcp_url",
  "env-url.test": "KAGURA_MCP_URL",
  "explicit.test": "explicit mcpUrl",
  "profile.test": "profile stored URL",
  "memory.kagura-ai.com": "default",
};

interface FileSpec {
  api_key?: string;
  mcp_url?: string;
}

/** One cell's sources. */
interface Cell {
  name: string;
  env: boolean;
  envUrl: boolean;
  profile: boolean;
  cwd?: FileSpec;
  home?: FileSpec;
}

const CREDENTIALS = [
  "env",
  "profile",
  "cwdKey",
  "homeKey",
  "cwdBlank+env",
  "cwdBlank+profile",
  "env+profile",
  "cwdKey+env",
  "cwdKey+profile",
];
const URLS = ["none", "cwdUrl", "homeUrl", "envUrl", "cwdUrl+envUrl"];

function cell(credentials: string, urls: string): Cell {
  const c = credentials.split("+");
  const u = urls.split("+");
  const out: Cell = {
    name: `${credentials} | ${urls}`,
    env: c.includes("env"),
    envUrl: u.includes("envUrl"),
    profile: c.includes("profile"),
  };
  if (c.includes("cwdKey")) out.cwd = { api_key: CWD_KEY };
  if (c.includes("cwdBlank")) out.cwd = { api_key: "   " };
  if (c.includes("homeKey")) out.home = { api_key: HOME_KEY };
  if (u.includes("cwdUrl")) out.cwd = { ...out.cwd, mcp_url: "https://cwd-file.test/mcp" };
  if (u.includes("homeUrl")) out.home = { ...out.home, mcp_url: "https://home-file.test/mcp" };
  return out;
}

const CELLS = CREDENTIALS.flatMap((c) => URLS.map((u) => cell(c, u)));

// --- the rule ---------------------------------------------------------------

type Source = "env" | "profile" | "cwd" | "home";

/** The `.kagura.json` the loader reads: the current directory's, else home's. */
function loaded(c: Cell): { where: "cwd" | "home"; spec: FileSpec } | null {
  if (c.cwd) return { where: "cwd", spec: c.cwd };
  if (c.home) return { where: "home", spec: c.home };
  return null;
}

function fileKey(file: { where: "cwd" | "home"; spec: FileSpec } | null): Source | null {
  return file && typeof file.spec.api_key === "string" && file.spec.api_key.trim() ? file.where : null;
}

/** The SDK chain: KAGURA_API_KEY, the OAuth profile, the loaded file's key. */
function chain(c: Cell): Source | null {
  if (c.env) return "env";
  if (c.profile) return "profile";
  return fileKey(loaded(c));
}

/** The MCP commands: a file key first (unchanged precedence), then the chain. */
function mcpChain(c: Cell): Source | null {
  return fileKey(loaded(c)) ?? (c.env ? "env" : c.profile ? "profile" : null);
}

function credentialName(source: Source): string {
  return source === "env" ? "KAGURA_API_KEY" : source === "profile" ? "OAuth profile token" : `${source} .kagura.json api_key`;
}

/** The URL a credential of `source` goes to with no explicit URL. */
function destination(c: Cell, source: Source): string {
  if (source === "env") return c.envUrl ? "KAGURA_MCP_URL" : "default";
  if (source === "profile") return "profile stored URL";
  const spec = source === "cwd" ? c.cwd : c.home;
  return spec?.mcp_url ? `${source} .kagura.json mcp_url` : "default";
}

function pair(c: Cell, source: Source | null, explicitUrl = false): string {
  if (source === null) return "none";
  return `${credentialName(source)} -> ${explicitUrl ? "explicit mcpUrl" : destination(c, source)}`;
}

/** Whether a CLI path that used `dest` should name the loaded file's unused mcp_url. */
function notice(file: { where: "cwd" | "home"; spec: FileSpec } | null, used: Source | null, dest: string): boolean {
  if (file === null || !file.spec.mcp_url || used === null) return false;
  if (used === file.where) return false;
  return dest !== `${file.where} .kagura.json mcp_url`;
}

/** `setup claude` reads the project's own file only (here, the current directory's). */
function setupClaudeSource(c: Cell): "cwd" | "env" | null {
  if (c.cwd?.api_key?.trim()) return "cwd";
  return c.env ? "env" : null;
}

function setupClaudeDest(c: Cell, source: "cwd" | "env" | "typed"): string {
  if (source === "cwd") return c.cwd?.mcp_url ? "cwd .kagura.json mcp_url" : "default";
  if (source === "typed") return "default";
  return c.envUrl ? "KAGURA_MCP_URL" : "default";
}

interface Expected {
  result: string;
  /** Whether exactly one stderr line names the unused file mcp_url (CLI paths only). */
  notice?: boolean;
}

const EXPECT: Record<string, (c: Cell) => Expected> = {
  "lib KaguraClient({})": (c) => ({ result: pair(c, chain(c)) }),
  "lib KaguraClient({mcpUrl})": (c) => ({ result: pair(c, chain(c), true) }),
  "lib KaguraClient({apiKey})": () => ({ result: "explicit apiKey -> default" }),
  "lib MemoryClient.fromMcpUrl({})": (c) => ({ result: pair(c, chain(c)) }),
  "cli MCP (context list)": (c) => {
    const used = mcpChain(c);
    return { result: pair(c, used), notice: used !== null && notice(loaded(c), used, destination(c, used)) };
  },
  "cli MCP query (bootstrap --notices off)": (c) => {
    const used = mcpChain(c);
    return { result: pair(c, used), notice: used !== null && notice(loaded(c), used, destination(c, used)) };
  },
  "cli REST resolved (guardrails digest)": (c) => {
    const used = chain(c);
    return { result: pair(c, used), notice: used !== null && notice(loaded(c), used, destination(c, used)) };
  },
  "cli REST chain (resource list)": (c) => {
    const used = chain(c);
    return { result: pair(c, used), notice: used !== null && notice(loaded(c), used, destination(c, used)) };
  },
  "cli doctor": (c) => {
    const used = chain(c);
    return { result: pair(c, used), notice: used !== null && notice(loaded(c), used, destination(c, used)) };
  },
  "cli setup claude (written .mcp.json)": (c) => {
    const used = setupClaudeSource(c);
    if (used === null) return { result: "none", notice: false };
    const dest = setupClaudeDest(c, used);
    const file = c.cwd ? { where: "cwd" as const, spec: c.cwd } : null;
    return { result: `${credentialName(used)} -> ${dest}`, notice: notice(file, used, dest) };
  },
  "cli setup claude --api-key typed (written .mcp.json)": (c) => {
    const dest = setupClaudeDest(c, "typed");
    // A typed key is no file's: the file's mcp_url is passed over.
    return { result: `explicit apiKey -> ${dest}`, notice: Boolean(c.cwd?.mcp_url) };
  },
  "cli setup claude --scope user (printed add-json entry)": (c) => {
    const used = setupClaudeSource(c);
    if (used === null) return { result: "none", notice: false };
    // The entry sends $KAGURA_MCP_API_KEY, not the project file's key, so
    // that file's mcp_url is never its URL: setup refuses instead.
    if (used === "cwd" && c.cwd?.mcp_url) return { result: "refused", notice: false };
    const dest = used === "cwd" ? "default" : c.envUrl ? "KAGURA_MCP_URL" : "default";
    const file = c.cwd ? { where: "cwd" as const, spec: c.cwd } : null;
    return { result: `$KAGURA_MCP_API_KEY -> ${dest}`, notice: notice(file, used, dest) };
  },
  "cli setup claude --mcp-url typed (written .mcp.json)": (c) => {
    const used = setupClaudeSource(c);
    return { result: used === null ? "none" : `${credentialName(used)} -> explicit mcpUrl`, notice: false };
  },
  "cli setup codex --dry-run (entry sends $KAGURA_API_KEY)": (c) => {
    const dest = c.envUrl ? "KAGURA_MCP_URL" : "default";
    const file = loaded(c);
    return { result: `$KAGURA_API_KEY -> ${dest}`, notice: Boolean(file?.spec.mcp_url) };
  },
  "mcp proxy (kagura-memory-mcp --no-login)": (c) => ({
    result: c.profile ? "OAuth profile token -> profile stored URL" : "none",
  }),
};

// --- the harness ------------------------------------------------------------

const requests: { url: string; auth: string | null }[] = [];
const recorder: typeof fetch = async (input, init) => {
  requests.push({
    url: input instanceof Request ? input.url : String(input),
    auth: new Headers(init?.headers).get("authorization"),
  });
  throw new Error("recorded at the transport; no network in tests");
};

function shown(r: { url: string; auth: string | null } | undefined): string {
  if (r === undefined) return "none";
  const host = new URL(r.url).host;
  const credential = r.auth === null ? "no credential" : (CREDENTIAL[r.auth] ?? `unknown (${r.auth.length} chars)`);
  return `${credential} -> ${DESTINATION[host] ?? host}`;
}

interface Sandbox {
  project: string;
  home: string;
  credentialsPath: string;
  root: string;
}

const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_CWD = process.cwd();

function enter(c: Cell): Sandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "kagura-pairing-"));
  const home = path.join(root, "home");
  const project = path.join(root, "project");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(project, ".git"), { recursive: true });
  for (const key of Object.keys(process.env)) if (key.startsWith("KAGURA_")) delete process.env[key];
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
  process.env.CODEX_HOME = path.join(root, "codex");
  if (c.env) process.env.KAGURA_API_KEY = ENV_KEY;
  if (c.envUrl) process.env.KAGURA_MCP_URL = "https://env-url.test/mcp";
  if (c.cwd) fs.writeFileSync(path.join(project, ".kagura.json"), JSON.stringify(c.cwd));
  if (c.home) fs.writeFileSync(path.join(home, ".kagura.json"), JSON.stringify(c.home));
  const credentialsPath = path.join(home, ".kagura", "credentials.json");
  if (c.profile) {
    fs.mkdirSync(path.dirname(credentialsPath), { recursive: true });
    const cf = emptyCredentialsFile();
    setProfile(cf, "default", {
      server: "https://profile.test",
      mcpUrl: "https://profile.test/mcp",
      clientId: "kagura-cli",
      accessToken: "at-profile",
      refreshToken: "rt-profile",
      tokenType: "Bearer",
      expiresAt: new Date(Date.now() + 3600_000),
      scope: DEFAULT_SCOPE,
      workspaceId: CTX,
      workspaceName: "Acme",
      userEmail: "dev@example.test",
      issuedAt: new Date(),
    });
    cf.defaultProfile = "default";
    saveCredentialsFile(cf, credentialsPath);
  }
  process.chdir(project);
  resetStateCache();
  resetProfileWarnings();
  requests.length = 0;
  return { project, home, credentialsPath, root };
}

function leave(box: Sandbox): void {
  process.chdir(ORIGINAL_CWD);
  for (const key of Object.keys(process.env)) if (!(key in ORIGINAL_ENV)) delete process.env[key];
  Object.assign(process.env, ORIGINAL_ENV);
  fs.rmSync(box.root, { recursive: true, force: true });
  resetStateCache();
}

/** The bin's own wiring, with its terminal, PATH and processes replaced. */
function bin(out: string[], err: string[], credentialsPath: string): CliDeps {
  return productionDeps({
    write: (line: string) => out.push(line),
    writeError: (line: string) => err.push(line),
    confirm: async () => true,
    openBrowser: async () => false,
    which: () => null,
    execFile: async () => ({ code: 127, stdout: "", stderr: "" }),
    execAttached: undefined,
    stdinIsTty: () => false,
    login: async () => {
      throw new Error("no login in tests");
    },
    refresh: async () => {
      throw new Error("no refresh in tests");
    },
    readStdin: () => null,
    spawnChild: async () => 127,
    fetch: recorder,
    credentialsPath,
  });
}

interface Run {
  result: string;
  err: string[];
}

async function cli(argv: string[], box: Sandbox): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(argv, bin(out, err, box.credentialsPath));
  return { code, out, err };
}

async function viaCli(argv: string[], box: Sandbox): Promise<Run> {
  const r = await cli(argv, box);
  return { result: shown(requests[0]), err: r.err };
}

async function writtenEntry(argv: string[], box: Sandbox): Promise<Run> {
  const r = await cli(argv, box);
  const file = path.join(box.project, ".mcp.json");
  if (!fs.existsSync(file)) return { result: "none", err: r.err };
  const entry = JSON.parse(fs.readFileSync(file, "utf-8")).mcpServers["kagura-memory"];
  return { result: shown({ url: entry.url, auth: entry.headers.Authorization }), err: r.err };
}

async function library(build: () => KaguraClient | MemoryClient): Promise<Run> {
  let client: KaguraClient | MemoryClient;
  try {
    client = build();
  } catch {
    return { result: "none", err: [] };
  }
  if (client instanceof KaguraClient) await client.listContexts().catch(() => undefined);
  else await client.getGuardrailDigest(CTX).catch(() => undefined);
  return { result: shown(requests[0]), err: [] };
}

const PATHS: Record<string, (box: Sandbox) => Promise<Run>> = {
  "lib KaguraClient({})": () => library(() => new KaguraClient({})),
  "lib KaguraClient({mcpUrl})": () => library(() => new KaguraClient({ mcpUrl: "https://explicit.test/mcp" })),
  "lib KaguraClient({apiKey})": () => library(() => new KaguraClient({ apiKey: EXPLICIT_KEY })),
  "lib MemoryClient.fromMcpUrl({})": () => library(() => MemoryClient.fromMcpUrl({})),
  "cli MCP (context list)": (box) => viaCli(["context", "list"], box),
  "cli MCP query (bootstrap --notices off)": (box) => viaCli(["bootstrap", "-c", CTX, "--notices", "off"], box),
  "cli REST resolved (guardrails digest)": (box) => viaCli(["guardrails", "digest", CTX], box),
  "cli REST chain (resource list)": (box) => viaCli(["resource", "list"], box),
  "cli doctor": (box) => viaCli(["doctor", "--json"], box),
  "cli setup claude (written .mcp.json)": (box) => writtenEntry(["setup", "claude", "-y"], box),
  "cli setup claude --api-key typed (written .mcp.json)": (box) =>
    writtenEntry(["setup", "claude", "-y", "--api-key", EXPLICIT_KEY], box),
  "cli setup claude --scope user (printed add-json entry)": async (box) => {
    const r = await cli(["setup", "claude", "-y", "--scope", "user"], box);
    if (r.err.some((line) => line.includes("the user-scope entry sends") && line.includes("Nothing was written"))) {
      return { result: "refused", err: r.err };
    }
    const line = r.err.find((l) => l.includes("add-json"));
    if (line === undefined) return { result: "none", err: r.err };
    const entry = JSON.parse(/'(\{.*\})'/.exec(line)![1]!) as { url: string; headers: { Authorization: string } };
    const host = new URL(entry.url).host;
    const auth = entry.headers.Authorization === "Bearer ${KAGURA_MCP_API_KEY}" ? "$KAGURA_MCP_API_KEY" : "other";
    return { result: `${auth} -> ${DESTINATION[host] ?? host}`, err: r.err };
  },
  "cli setup claude --mcp-url typed (written .mcp.json)": (box) =>
    writtenEntry(["setup", "claude", "-y", "--mcp-url", "https://explicit.test/mcp"], box),
  "cli setup codex --dry-run (entry sends $KAGURA_API_KEY)": async (box) => {
    const r = await cli(["setup", "codex", "--dry-run", "-y"], box);
    if (r.code !== 0) return { result: `exit ${r.code}`, err: r.err };
    const host = new URL(JSON.parse(r.out.join("\n")).mcp_url as string).host;
    return { result: `$KAGURA_API_KEY -> ${DESTINATION[host] ?? host}`, err: r.err };
  },
  "mcp proxy (kagura-memory-mcp --no-login)": async (box) => {
    const input = new PassThrough();
    const done = runProxy(["--no-login", "--no-browser", "--credentials", box.credentialsPath], {
      input,
      output: () => undefined,
      error: () => undefined,
      signal: new AbortController().signal,
      env: {},
      fetch: recorder,
    });
    input.end(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } },
      })}\n`,
    );
    await done;
    return { result: shown(requests[0]), err: [] };
  },
};

const NOTICE =
  /^Note: the mcp_url in .*\.kagura\.json \(https:\/\/[a-z-]+\.test\/mcp\) (was not used|is not the entry's URL)/;

// --- the table --------------------------------------------------------------

const results = new Map<string, Run>();

beforeAll(async () => {
  vi.stubGlobal("fetch", recorder);
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  try {
    for (const c of CELLS) {
      for (const [name, run] of Object.entries(PATHS)) {
        const box = enter(c);
        try {
          results.set(`${c.name} :: ${name}`, await run(box));
        } finally {
          leave(box);
        }
      }
    }
  } finally {
    warn.mockRestore();
    vi.unstubAllGlobals();
  }
}, 120_000);

afterAll(() => {
  results.clear();
});

describe.each(Object.keys(PATHS))("%s", (pathName) => {
  it.each(CELLS.map((c) => [c.name, c] as const))("%s", (_name, c) => {
    const got = results.get(`${c.name} :: ${pathName}`)!;
    const want = EXPECT[pathName]!(c);
    expect(got.result).toBe(want.result);
    if (want.notice !== undefined) {
      const notices = got.err.filter((line) => NOTICE.test(line));
      expect(notices).toHaveLength(want.notice ? 1 : 0);
      for (const line of got.err) {
        // The key is never printed, in a notice or anywhere else on stderr.
        for (const key of [ENV_KEY, CWD_KEY, HOME_KEY, EXPLICIT_KEY, "at-profile"]) {
          expect(line).not.toContain(key);
        }
      }
    }
  });
});

describe("the table's own sanity", () => {
  it("never pairs a file mcp_url with a credential from elsewhere", () => {
    for (const [key, run] of results) {
      const [cred, dest] = run.result.split(" -> ");
      if (dest === undefined || !dest.endsWith(".kagura.json mcp_url")) continue;
      const where = dest.split(" ")[0];
      expect(cred, key).toBe(`${where} .kagura.json api_key`);
    }
  });

  it("covers every cell of every path", () => {
    expect(results.size).toBe(CELLS.length * Object.keys(PATHS).length);
  });
});
