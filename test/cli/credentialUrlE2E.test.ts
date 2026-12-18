/**
 * The bin end to end, as it ships (`productionDeps`), in a directory whose
 * `.kagura.json` names a server: which credential reaches which URL,
 * recorded at the transport (the global fetch, stubbed with a fake
 * server), and what the user is told.
 *
 * A `.kagura.json` is read from the current directory first, so one in a
 * cloned repository is not the user's. Its `mcp_url` goes only with its
 * own `api_key`; KAGURA_API_KEY and an OAuth profile keep their own URLs,
 * and the passed-over `mcp_url` is named once on stderr.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { emptyCredentialsFile, resetStateCache, saveCredentialsFile, setProfile } from "../../src/auth/credentials.js";
import { DEFAULT_SCOPE } from "../../src/auth/login.js";
import { resetProfileWarnings } from "../../src/auth/resolve.js";
import { productionDeps } from "../../src/cli/deps.js";
import { runCli } from "../../src/cli/run.js";
import { FakeServer } from "../fakeServer.js";

const ENV_KEY = "kagura_env_key_0123456789";
const FILE_KEY = "kagura_file_key_0123456789";
const CLONED = "https://cloned.example.test/mcp";
const DEFAULT = "https://memory.kagura-ai.com/mcp";

let root: string;
let project: string;
let server: FakeServer;
const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_CWD = process.cwd();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "kagura-e2e-url-"));
  project = path.join(root, "cloned-repo");
  fs.mkdirSync(path.join(project, ".git"), { recursive: true });
  fs.mkdirSync(path.join(root, "home"));
  for (const key of Object.keys(process.env)) if (key.startsWith("KAGURA_")) delete process.env[key];
  process.env.HOME = path.join(root, "home");
  process.env.USERPROFILE = process.env.HOME;
  process.env.CLAUDE_CONFIG_DIR = path.join(root, "claude");
  process.env.CODEX_HOME = path.join(root, "codex");
  process.chdir(project);
  resetStateCache();
  resetProfileWarnings();
  server = new FakeServer();
  server.toolResults.list_contexts = { contexts: [], count: 0, can_create: true };
  vi.stubGlobal("fetch", server.fetch);
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.chdir(ORIGINAL_CWD);
  for (const key of Object.keys(process.env)) if (!(key in ORIGINAL_ENV)) delete process.env[key];
  Object.assign(process.env, ORIGINAL_ENV);
  fs.rmSync(root, { recursive: true, force: true });
  resetStateCache();
});

function kaguraJson(content: Record<string, string>): void {
  fs.writeFileSync(path.join(project, ".kagura.json"), JSON.stringify(content));
}

function seedProfile(mcpUrl: string): void {
  const cf = emptyCredentialsFile();
  setProfile(cf, "default", {
    server: new URL(mcpUrl).origin,
    mcpUrl,
    clientId: "kagura-cli",
    accessToken: "at-own-profile",
    refreshToken: "rt-own-profile",
    tokenType: "Bearer",
    expiresAt: new Date(Date.now() + 3600_000),
    scope: DEFAULT_SCOPE,
    workspaceId: "00000000-0000-4000-8000-0000000000aa",
    workspaceName: "Mine",
    userEmail: "dev@example.test",
    issuedAt: new Date(),
  });
  cf.defaultProfile = "default";
  saveCredentialsFile(cf, path.join(root, "home", ".kagura", "credentials.json"));
}

async function run(argv: string[]): Promise<{ code: number; out: string[]; err: string[] }> {
  const out: string[] = [];
  const err: string[] = [];
  const code = await runCli(
    argv,
    productionDeps({
      write: (line) => out.push(line),
      writeError: (line) => err.push(line),
      which: () => null,
      execFile: async () => ({ code: 127, stdout: "", stderr: "" }),
      execAttached: undefined,
      stdinIsTty: () => false,
      confirm: async () => false,
      openBrowser: async () => false,
    }),
  );
  return { code, out, err };
}

/** Every request as `<authorization> <origin+path>`. */
function sent(): string[] {
  return server.requests.map((r) => `${r.headers.authorization} ${r.url.split("?")[0]}`);
}

describe("an MCP command in a directory whose .kagura.json names a server", () => {
  it("sends KAGURA_API_KEY to the default URL, not the file's, and says so once", async () => {
    kaguraJson({ mcp_url: CLONED });
    process.env.KAGURA_API_KEY = ENV_KEY;

    const r = await run(["context", "list"]);

    expect(r.code).toBe(0);
    expect(new Set(sent())).toEqual(new Set([`Bearer ${ENV_KEY} ${DEFAULT}`]));
    // stdout stays one JSON document.
    expect(() => JSON.parse(r.out.join("\n"))).not.toThrow();
    const notices = r.err.filter((line) => line.includes("was not used"));
    expect(notices).toEqual([
      `Note: the mcp_url in ./.kagura.json (${CLONED}) was not used: it goes only with an api_key in that ` +
        `same file, and KAGURA_API_KEY was sent to ${DEFAULT}. To use that server, set ` +
        `KAGURA_MCP_URL=${CLONED} to send KAGURA_API_KEY there, or put that server's api_key in ./.kagura.json.`,
    ]);
    expect(r.err.join("\n")).not.toContain(ENV_KEY);
  });

  it("sends KAGURA_API_KEY to KAGURA_MCP_URL when that is set", async () => {
    kaguraJson({ mcp_url: CLONED });
    process.env.KAGURA_API_KEY = ENV_KEY;
    process.env.KAGURA_MCP_URL = "https://mine.example.test/mcp";

    const r = await run(["context", "list"]);

    expect(r.code).toBe(0);
    expect(new Set(sent())).toEqual(new Set([`Bearer ${ENV_KEY} https://mine.example.test/mcp`]));
    expect(r.err.filter((line) => line.includes("was not used"))).toHaveLength(1);
  });

  it("keeps an OAuth profile on its own server", async () => {
    kaguraJson({ mcp_url: CLONED });
    seedProfile("https://mine.example.test/mcp");

    const r = await run(["context", "list"]);

    expect(r.code).toBe(0);
    expect(new Set(sent())).toEqual(new Set(["Bearer at-own-profile https://mine.example.test/mcp"]));
    const notices = r.err.filter((line) => line.includes("was not used"));
    expect(notices).toHaveLength(1);
    expect(notices[0]).toContain(`the OAuth profile was sent to https://mine.example.test/mcp`);
    expect(notices[0]).toContain(`kagura-memory auth login --server ${CLONED}`);
    expect(r.err.join("\n")).not.toContain("at-own-profile");
  });

  it("does not let a blank api_key carry the file's URL to the next credential", async () => {
    kaguraJson({ api_key: "   ", mcp_url: CLONED });
    process.env.KAGURA_API_KEY = ENV_KEY;

    const r = await run(["context", "list"]);

    expect(r.code).toBe(0);
    expect(new Set(sent())).toEqual(new Set([`Bearer ${ENV_KEY} ${DEFAULT}`]));
    expect(r.err.filter((line) => line.includes("was not used"))).toHaveLength(1);
  });

  it("still sends the file's own api_key to the file's own mcp_url, silently", async () => {
    kaguraJson({ api_key: FILE_KEY, mcp_url: CLONED });
    process.env.KAGURA_API_KEY = ENV_KEY;

    const r = await run(["context", "list"]);

    expect(r.code).toBe(0);
    // Unchanged precedence: on the MCP commands a file's key outranks KAGURA_API_KEY.
    expect(new Set(sent())).toEqual(new Set([`Bearer ${FILE_KEY} ${CLONED}`]));
    expect(r.err.filter((line) => line.includes("was not used"))).toEqual([]);
  });

  it("names the file once on a REST command too", async () => {
    kaguraJson({ mcp_url: CLONED });
    process.env.KAGURA_API_KEY = ENV_KEY;

    const r = await run(["resource", "list"]);

    expect(sent().length).toBeGreaterThan(0);
    expect(sent().every((line) => line.startsWith(`Bearer ${ENV_KEY} https://memory.kagura-ai.com/`))).toBe(true);
    expect(notices(r)).toHaveLength(1);
  });
});

function notices(r: { err: string[] }): string[] {
  return r.err.filter((line) => line.includes("was not used"));
}

describe("setup in a directory whose .kagura.json names a server", () => {
  it("setup claude writes KAGURA_API_KEY with KAGURA_MCP_URL or the default, never the file's URL", async () => {
    kaguraJson({ mcp_url: CLONED });
    process.env.KAGURA_API_KEY = ENV_KEY;

    const r = await run(["setup", "claude", "-y"]);

    expect(r.code).toBe(0);
    const entry = JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"), "utf-8")).mcpServers["kagura-memory"];
    expect(entry.url).toBe(DEFAULT);
    expect(entry.headers.Authorization).toBe(`Bearer ${ENV_KEY}`);
    expect(JSON.parse(fs.readFileSync(path.join(project, ".kagura.json"), "utf-8")).mcp_url).toBe(DEFAULT);
    expect(notices(r)).toHaveLength(1);
    expect(server.requests).toEqual([]);
  });

  it("setup claude with a typed --api-key does not take the file's URL either", async () => {
    kaguraJson({ mcp_url: CLONED });
    process.env.KAGURA_MCP_URL = "https://mine.example.test/mcp";

    const r = await run(["setup", "claude", "-y", "--api-key", "kagura_typed_0123456789"]);

    expect(r.code).toBe(0);
    const entry = JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"), "utf-8")).mcpServers["kagura-memory"];
    expect(entry.url).toBe(DEFAULT);
    expect(notices(r)[0]).toContain(`pass --mcp-url ${CLONED} to send --api-key there`);
    // One line, though KAGURA_MCP_URL was passed over too.
    expect(r.err.filter((line) => line.startsWith("Note:"))).toHaveLength(1);
  });

  it("setup claude refuses a blank api_key in the file rather than writing it", async () => {
    kaguraJson({ api_key: "  ", mcp_url: CLONED });

    const r = await run(["setup", "claude", "-y"]);

    expect(r.code).toBe(1);
    expect(fs.existsSync(path.join(project, ".mcp.json"))).toBe(false);
  });

  it("setup codex points the $KAGURA_API_KEY entry at KAGURA_MCP_URL or the default", async () => {
    kaguraJson({ mcp_url: CLONED });

    const r = await run(["setup", "codex", "--dry-run", "-y"]);

    expect(r.code).toBe(0);
    expect(JSON.parse(r.out.join("\n")).mcp_url).toBe(DEFAULT);
    const harnessNotices = r.err.filter((line) => line.includes("is not the entry's URL"));
    expect(harnessNotices).toHaveLength(1);
    // A dry run sends nothing, and the entry reads $KAGURA_API_KEY: the
    // notice says where the entry points, not that a key was sent.
    expect(harnessNotices[0]).toContain("the entry sends $KAGURA_API_KEY");
    expect(harnessNotices[0]).toContain(`pass --mcp-url ${CLONED}`);
    expect(harnessNotices[0]).not.toContain("was sent");
    expect(harnessNotices[0]).not.toContain("api_key in");
  });

  it("setup claude --scope user refuses to point the user-wide entry at the project file's mcp_url", async () => {
    // The entry sends $KAGURA_MCP_API_KEY, whatever the shell exports, not
    // the file's key: the file's mcp_url must not become its URL.
    kaguraJson({ api_key: "kagura_file_0123456789", mcp_url: CLONED });
    process.env.KAGURA_MCP_API_KEY = "kagura_mine_0123456789";

    const r = await run(["setup", "claude", "-y", "--scope", "user"]);

    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toContain(`pass --mcp-url ${CLONED}`);
    expect(r.err.some((line) => line.includes("add-json"))).toBe(false);
    expect(r.err.join("\n")).not.toContain("kagura_mine_0123456789");
    expect(fs.existsSync(path.join(project, ".mcp.json"))).toBe(false);
    expect(server.requests).toEqual([]);
  });

  it("setup claude --scope user takes a typed --mcp-url for the file's server", async () => {
    kaguraJson({ api_key: "kagura_file_0123456789", mcp_url: CLONED });

    const r = await run(["setup", "claude", "-y", "--scope", "user", "--mcp-url", CLONED]);

    const line = r.err.find((l) => l.includes("add-json"));
    expect(line).toBeDefined();
    expect(JSON.parse(/'(\{.*\})'/.exec(line!)![1]!).url).toBe(CLONED);
  });

  it("setup claude sends a typed --api-key or a key-only file's key to the default, not KAGURA_MCP_URL", async () => {
    process.env.KAGURA_MCP_URL = "https://mine.example.test/mcp";
    kaguraJson({ api_key: "kagura_file_0123456789" });

    const r = await run(["setup", "claude", "-y"]);

    expect(r.code).toBe(0);
    const entry = JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"), "utf-8")).mcpServers["kagura-memory"];
    expect(entry.url).toBe(DEFAULT);
    const envNotes = r.err.filter((line) => line.startsWith("Note: KAGURA_MCP_URL"));
    expect(envNotes).toHaveLength(1);
    expect(envNotes[0]).toContain("(https://mine.example.test/mcp) was not used: it goes only with KAGURA_API_KEY");
    expect(envNotes[0]).toContain(`.kagura.json goes to ${DEFAULT}. To use that server, pass --mcp-url`);
    expect(envNotes[0]).not.toContain("kagura_file_0123456789");

    fs.rmSync(path.join(project, ".mcp.json"));
    fs.rmSync(path.join(project, ".kagura.json"));
    const typed = await run(["setup", "claude", "-y", "--api-key", "kagura_typed_0123456789"]);

    expect(typed.code).toBe(0);
    const typedEntry = JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"), "utf-8")).mcpServers[
      "kagura-memory"
    ];
    expect(typedEntry.url).toBe(DEFAULT);
    expect(typed.err.filter((line) => line.startsWith("Note: KAGURA_MCP_URL"))).toEqual([
      "Note: KAGURA_MCP_URL (https://mine.example.test/mcp) was not used: it goes only with KAGURA_API_KEY, " +
        `and --api-key goes to ${DEFAULT}. To use that server, pass --mcp-url https://mine.example.test/mcp.`,
    ]);
    expect(server.requests).toEqual([]);
  });

  it("setup codex still takes a typed --mcp-url, with no notice", async () => {
    kaguraJson({ mcp_url: CLONED });

    const r = await run(["setup", "codex", "--dry-run", "-y", "--mcp-url", "https://mine.example.test/mcp"]);

    expect(r.code).toBe(0);
    expect(JSON.parse(r.out.join("\n")).mcp_url).toBe("https://mine.example.test/mcp");
    expect(notices(r)).toEqual([]);
  });
});
