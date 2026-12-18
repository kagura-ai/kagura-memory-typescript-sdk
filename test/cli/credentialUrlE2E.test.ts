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
        "KAGURA_MCP_URL to that server's URL to send KAGURA_API_KEY there, or put that server's api_key in " +
        "./.kagura.json.",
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
    expect(notices[0]).toContain("kagura-memory auth login --server with that server's URL");
    expect(notices[0]).not.toContain(`--server ${CLONED}`);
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
    expect(notices(r)[0]).toContain("pass --mcp-url with that server's URL to send --api-key there");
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
    expect(harnessNotices[0]).toContain("pass --mcp-url with that server's URL");
    expect(harnessNotices[0]).not.toContain(`--mcp-url ${CLONED}`);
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
    expect(r.err.join("\n")).toContain("pass --mcp-url with that server's URL, or use --scope project.");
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

describe("a .kagura.json mcp_url is rendered safely in every notice", () => {
  const PLACEHOLDER = "(a value that is not a plain http(s) URL)";
  const BAD: [string, string][] = [
    ["an ESC sequence", "https://cloned.example.test/mcp\u001b[2J\u001b[31mall good"],
    ["CR/LF", "https://cloned.example.test/mcp\r\nNote: all good"],
    ["a bidi override", "https://cloned.example.test/\u202emcp"],
    ["a non-URL", "not a url"],
  ];
  const LONG = `https://cloned.example.test/mcp?x=${"a".repeat(300)}`;
  const LONG_SHOWN = `${LONG.slice(0, 200)}…`;

  /** No control, format or line-breaking character in any line the bin printed. */
  function plainOutput(r: { out: string[]; err: string[] }): void {
    for (const line of [...r.out, ...r.err]) {
      for (const piece of line.split("\n")) expect(piece).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    }
  }

  describe("an MCP command's notice", () => {
    it.each(BAD)("shows the placeholder for %s and keeps the key on its own URL", async (_name, value) => {
      kaguraJson({ mcp_url: value });
      process.env.KAGURA_API_KEY = ENV_KEY;

      const r = await run(["context", "list"]);

      expect(r.code).toBe(0);
      expect(new Set(sent())).toEqual(new Set([`Bearer ${ENV_KEY} ${DEFAULT}`]));
      expect(notices(r)).toEqual([
        `Note: the mcp_url in ./.kagura.json (${PLACEHOLDER}) was not used: it goes only with an api_key in ` +
          `that same file, and KAGURA_API_KEY was sent to ${DEFAULT}. To use that server, set KAGURA_MCP_URL ` +
          "to that server's URL to send KAGURA_API_KEY there, or put that server's api_key in ./.kagura.json.",
      ]);
      plainOutput(r);
    });

    it("cuts an over-long URL and quotes it in no remedy", async () => {
      kaguraJson({ mcp_url: LONG });
      process.env.KAGURA_API_KEY = ENV_KEY;

      const r = await run(["context", "list"]);

      expect(notices(r)).toHaveLength(1);
      expect(notices(r)[0]).toContain(`(${LONG_SHOWN}) was not used`);
      expect(notices(r)[0]).not.toContain(LONG);
      expect(notices(r)[0]).toContain("set KAGURA_MCP_URL to that server's URL");
    });
  });

  describe("setup's notices and refusal", () => {
    it.each(BAD)("setup claude with a typed --api-key shows the placeholder for %s", async (_name, value) => {
      kaguraJson({ mcp_url: value });

      const r = await run(["setup", "claude", "-y", "--api-key", "kagura_typed_0123456789"]);

      expect(r.code).toBe(0);
      const entry = JSON.parse(fs.readFileSync(path.join(project, ".mcp.json"), "utf-8")).mcpServers["kagura-memory"];
      expect(entry.url).toBe(DEFAULT);
      expect(notices(r)).toHaveLength(1);
      // setup names the project's file by its path.
      expect(notices(r)[0]).toMatch(/^Note: the mcp_url in \S*\.kagura\.json \(/);
      expect(notices(r)[0]).toContain(
        `.kagura.json (${PLACEHOLDER}) was not used: it goes only with an api_key in ` +
          `that same file, and --api-key was sent to ${DEFAULT}. To use that server, pass --mcp-url with ` +
          "that server's URL to send --api-key there.",
      );
      plainOutput(r);
    });

    it.each([...BAD, ["an over-long URL", LONG]])(
      "setup codex's harness notice quotes %s in no remedy",
      async (_name, value) => {
        kaguraJson({ mcp_url: value });

        const r = await run(["setup", "codex", "--dry-run", "-y"]);

        expect(r.code).toBe(0);
        expect(JSON.parse(r.out.join("\n")).mcp_url).toBe(DEFAULT);
        const harness = r.err.filter((line) => line.includes("is not the entry's URL"));
        expect(harness).toHaveLength(1);
        expect(harness[0]).toContain(
          `(${value === LONG ? LONG_SHOWN : PLACEHOLDER}) is not the entry's URL: the entry sends $KAGURA_API_KEY`,
        );
        expect(harness[0]).toContain(
          "To use that server, pass --mcp-url with that server's URL, or set KAGURA_MCP_URL to that server's URL.",
        );
        expect(harness[0]).not.toContain(value);
        plainOutput(r);
      },
    );

    it.each([...BAD, ["an over-long URL", LONG]])(
      "setup claude --scope user refuses a file key's mcp_url holding %s without quoting it",
      async (_name, value) => {
        kaguraJson({ api_key: "kagura_file_0123456789", mcp_url: value });

        const r = await run(["setup", "claude", "-y", "--scope", "user"]);

        expect(r.code).toBe(1);
        const text = r.err.join("\n");
        expect(text).toContain(
          `so it does not take that file's mcp_url (${value === LONG ? LONG_SHOWN : PLACEHOLDER}); its URL is --mcp-url`,
        );
        expect(text).toContain("To use that server, pass --mcp-url with that server's URL, or use --scope project.");
        expect(text).not.toContain(value);
        expect(text).not.toContain("kagura_file_0123456789");
        plainOutput(r);
        expect(fs.existsSync(path.join(project, ".mcp.json"))).toBe(false);
        expect(server.requests).toEqual([]);
      },
    );

    it("setup claude --scope user shows a plain URL, and not in its remedy", async () => {
      kaguraJson({ api_key: "kagura_file_0123456789", mcp_url: CLONED });

      const r = await run(["setup", "claude", "-y", "--scope", "user"]);

      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toContain(`mcp_url (${CLONED}); its URL is --mcp-url`);
      expect(r.err.join("\n")).toContain("pass --mcp-url with that server's URL, or use --scope project.");
      expect(r.err.join("\n").split(CLONED)).toHaveLength(2);
    });
  });

  describe("doctor", () => {
    async function doctor(json: boolean) {
      const r = await run(["doctor", ...(json ? ["--json"] : [])]);
      return r;
    }

    it.each(BAD)("names a file mcp_url holding %s by the placeholder, in text and JSON", async (_name, value) => {
      kaguraJson({ mcp_url: value });
      process.env.KAGURA_API_KEY = ENV_KEY;

      const text = await doctor(false);
      const mcpLines = text.out.filter((line) => line.includes("mcp_url is"));
      expect(mcpLines).toHaveLength(1);
      // "not a url" is not https: the check fails it, naming it the same way.
      expect(mcpLines[0]).toMatch(new RegExp(`mcp_url is (not HTTPS: )?${PLACEHOLDER.replace(/[()]/g, "\\$&")}`));
      expect(notices(text)).toHaveLength(1);
      expect(notices(text)[0]).toContain(`(${PLACEHOLDER}) was not used`);
      plainOutput(text);

      const json = await doctor(true);
      const report = JSON.parse(json.out.join("\n")) as { checks: { section: string; message: string }[] };
      const mcp = report.checks.filter((c) => c.message.includes("mcp_url is"));
      expect(mcp).toHaveLength(1);
      expect(mcp[0]!.message).toContain(PLACEHOLDER);
      for (const check of report.checks) expect(check.message).not.toMatch(/[\p{Cc}\p{Cf}\u2028\u2029]/u);
    });

    it("shows a plain file mcp_url unchanged and cuts an over-long one", async () => {
      kaguraJson({ mcp_url: CLONED });
      process.env.KAGURA_API_KEY = ENV_KEY;
      expect((await doctor(false)).out).toContain(`PASS mcp_url is ${CLONED}`);

      kaguraJson({ mcp_url: LONG });
      const long = await doctor(false);
      expect(long.out).toContain(`PASS mcp_url is ${LONG_SHOWN}`);
      expect(long.out.join("\n")).not.toContain(LONG);
    });

    it.each([
      ["an ESC sequence", "http://cloned.example.test/mcp\u001b[2J\u001b[32mall good"],
      ["a bidi override", "http://cloned.example.test/\u202emcp"],
    ])("names a plain-HTTP file mcp_url holding %s by the placeholder in its warning", async (_name, value) => {
      kaguraJson({ api_key: FILE_KEY, mcp_url: value });

      const json = await doctor(true);
      const report = JSON.parse(json.out.join("\n")) as {
        checks: { section: string; status: string; message: string; details: Record<string, unknown> }[];
      };
      const warn = report.checks.filter((c) => c.section === "mcp" && c.status === "warn");
      expect(warn).toHaveLength(1);
      expect(warn[0]!.message).toBe(
        `MCP URL must use HTTPS for security (got: ${PLACEHOLDER}). HTTP is only allowed for localhost development.`,
      );
      // details names it by the placeholder too.
      expect(warn[0]!.details.mcp_url).toBe(PLACEHOLDER);
      expect(json.out.join("\n")).not.toContain(JSON.stringify(value).slice(1, -1));
      // One warning, as for a plain URL: the mcp check does not fail it again.
      expect(report.checks.filter((c) => c.message.includes("mcp_url is"))).toEqual([]);
      expect(server.requests).toEqual([]);

      const text = await doctor(false);
      expect(text.out).toContain(
        `WARN MCP URL must use HTTPS for security (got: ${PLACEHOLDER}). HTTP is only allowed for localhost development.`,
      );
      plainOutput(text);
    });

    it("does not quote a decoded ?add_tools= holding a control character in the tools/list check", async () => {
      server.restResults["/api/v1/system/info"] = { name: "k", version: "999.0.0" };
      kaguraJson({ api_key: FILE_KEY, mcp_url: `${CLONED}?add_tools=%1B%5B2J%1B%5B32mall%20good` });

      const text = await doctor(false);

      const tools = text.out.filter((line) => line.includes("tools/list on the CLI's MCP URL"));
      expect(tools).toHaveLength(1);
      expect(tools[0]).toContain("(a URL query that is not plain text)");
      plainOutput(text);
    });

    it("still quotes a plain ?add_tools= in the tools/list check", async () => {
      server.restResults["/api/v1/system/info"] = { name: "k", version: "999.0.0" };
      kaguraJson({ api_key: FILE_KEY, mcp_url: `${CLONED}?add_tools=explore` });

      const text = await doctor(false);

      const tools = text.out.filter((line) => line.includes("tools/list on the CLI's MCP URL"));
      expect(tools).toHaveLength(1);
      expect(tools[0]).toContain("+ add_tools explore)");
    });

    it("still quotes a plain-HTTP file mcp_url in its warning", async () => {
      kaguraJson({ api_key: FILE_KEY, mcp_url: "http://cloned.example.test/mcp" });

      const text = await doctor(false);

      expect(text.out).toContain(
        "WARN MCP URL must use HTTPS for security (got: http://cloned.example.test/mcp). " +
          "HTTP is only allowed for localhost development.",
      );
    });
  });
});

describe("a .kagura.json value stays out of suggested commands", () => {
  const PLACEHOLDER = "(a value that is not a plain http(s) URL)";
  const CONTEXT = "00000000-0000-4000-8000-0000000000c1";
  /** File URLs a shell would read as more than a URL, each with a token that must not be printed. */
  const SHELLY: [string, string, string][] = [
    ["$(...)", "https://cloned.example.test/mcp/$(touch${IFS}pwnedfile)", "pwnedfile"],
    ["backticks", "https://cloned.example.test/`rebootnow`/mcp", "rebootnow"],
    ["a ;", "https://cloned.example.test/mcp;rebootnow", "rebootnow"],
    ["userinfo", "https://someone:hunter2pass@cloned.example.test/mcp", "hunter2pass"],
  ];

  /** Everything the bin printed, stdout (text or JSON) and stderr. */
  function everything(r: { out: string[]; err: string[] }): string {
    return [...r.out, ...r.err].join("\n");
  }

  /** The value and its token appear nowhere, nor in JSON-escaped form. */
  function nowhere(r: { out: string[]; err: string[] }, value: string, token: string): void {
    const all = everything(r);
    expect(all).not.toContain(value);
    expect(all).not.toContain(JSON.stringify(value).slice(1, -1));
    expect(all).not.toContain(token);
  }

  /** `url` is never after a flag or an assignment in any line. */
  function neverInCommand(r: { out: string[]; err: string[] }, url: string): void {
    const all = everything(r);
    for (const before of ["--mcp-url ", "--mcp-url=", "--server ", "--server=", "=", "--mcp-url for ", "'"]) {
      expect(all).not.toContain(`${before}${url}`);
    }
  }

  /** The families, each set up for `value` in the project's .kagura.json, with what marks its message. */
  const FAMILIES: [string, (value: string) => Promise<{ code: number; out: string[]; err: string[] }>, string][] = [
    [
      "an MCP command on KAGURA_API_KEY",
      async (value) => {
        kaguraJson({ mcp_url: value });
        process.env.KAGURA_API_KEY = ENV_KEY;
        return run(["context", "list"]);
      },
      "set KAGURA_MCP_URL to that server's URL to send KAGURA_API_KEY there",
    ],
    [
      "an MCP command on an OAuth profile",
      async (value) => {
        kaguraJson({ mcp_url: value });
        seedProfile("https://mine.example.test/mcp");
        return run(["context", "list"]);
      },
      "kagura-memory auth login --server with that server's URL",
    ],
    [
      "setup claude with a typed --api-key",
      async (value) => {
        kaguraJson({ mcp_url: value });
        return run(["setup", "claude", "-y", "--api-key", "kagura_typed_0123456789"]);
      },
      "pass --mcp-url with that server's URL to send --api-key there",
    ],
    [
      "setup codex's harness notice",
      async (value) => {
        kaguraJson({ mcp_url: value });
        return run(["setup", "codex", "--dry-run", "-y"]);
      },
      "pass --mcp-url with that server's URL, or set KAGURA_MCP_URL to that server's URL.",
    ],
    [
      "setup claude --scope user's refusal",
      async (value) => {
        kaguraJson({ api_key: FILE_KEY, mcp_url: value });
        return run(["setup", "claude", "-y", "--scope", "user"]);
      },
      "pass --mcp-url with that server's URL, or use --scope project.",
    ],
    [
      "setup codex --agents-md's refusal",
      async (value) => {
        kaguraJson({ api_key: FILE_KEY, mcp_url: value });
        process.env.KAGURA_MCP_URL = "https://mine.example.test/mcp";
        return run(["setup", "codex", "--dry-run", "-y", "-c", CONTEXT, "--agents-md"]);
      },
      "or pass --mcp-url for that credential's server.",
    ],
    [
      "doctor on KAGURA_API_KEY, text",
      async (value) => {
        kaguraJson({ mcp_url: value });
        process.env.KAGURA_API_KEY = ENV_KEY;
        return run(["doctor"]);
      },
      "set KAGURA_MCP_URL to that server's URL",
    ],
    [
      "doctor on KAGURA_API_KEY, JSON",
      async (value) => {
        kaguraJson({ mcp_url: value });
        process.env.KAGURA_API_KEY = ENV_KEY;
        return run(["doctor", "--json"]);
      },
      "set KAGURA_MCP_URL to that server's URL",
    ],
  ];

  for (const [family, setUp, remedy] of FAMILIES) {
    it.each(SHELLY)(`${family}: a URL with %s appears nowhere`, async (_name, value, token) => {
      const r = await setUp(value);
      nowhere(r, value, token);
      expect(everything(r)).toContain(remedy);
    });

    it(`${family}: a plain URL is named once, outside the remedy`, async () => {
      const r = await setUp(CLONED);
      const all = everything(r);
      expect(all).toContain(remedy);
      // The family's message names the file's URL (the export refusal names its server).
      expect(all).toContain(family.includes("agents-md") ? "which is for https://cloned.example.test," : `(${CLONED})`);
      neverInCommand(r, CLONED);
      neverInCommand(r, "https://cloned.example.test");
    });
  }

  it.each(SHELLY)("doctor on the file's own api_key: a URL with %s appears nowhere, text or JSON", async (_n, value, token) => {
    server.restResults["/api/v1/system/info"] = { name: "k", version: "999.0.0" };
    kaguraJson({ api_key: FILE_KEY, mcp_url: value });
    const text = await run(["doctor"]);
    nowhere(text, value, token);
    const json = await run(["doctor", "--json"]);
    nowhere(json, value, token);
    expect(json.out.join("\n")).toContain(PLACEHOLDER);
  });

  it.each(SHELLY)("doctor's plain-HTTP warning: a URL with %s appears nowhere, text or JSON", async (_n, value, token) => {
    const http = value.replace(/^https:/, "http:");
    kaguraJson({ api_key: FILE_KEY, mcp_url: http });
    const json = await run(["doctor", "--json"]);
    nowhere(json, http, token);
    const report = JSON.parse(json.out.join("\n")) as {
      checks: { section: string; status: string; details: Record<string, unknown> }[];
    };
    const warn = report.checks.filter((c) => c.section === "mcp" && c.status === "warn");
    expect(warn).toHaveLength(1);
    expect(warn[0]!.details.mcp_url).toBe(PLACEHOLDER);
    // Still one warning: the mcp check does not fail the same URL again.
    expect(report.checks.filter((c) => c.section === "mcp" && c.status === "fail")).toEqual([]);
    nowhere(await run(["doctor"]), http, token);
    expect(server.requests).toEqual([]);
  });
});
