/**
 * The pairing rule of `src/cli/credentialUrl.ts`, one function at a time.
 * The table across every client path is `test/credentialUrlPairing.test.ts`.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { describe, expect, it } from "vitest";

import { configCredential, DEFAULT_MCP_URL } from "../../src/auth/resolve.js";
import type { ResolvedAuth } from "../../src/auth/types.js";
import {
  configMcpUrl,
  mcpClientOptions,
  noteUnusedConfigUrl,
  typedSecretRefusal,
  unusedConfigUrlNotice,
  urlFor,
} from "../../src/cli/credentialUrl.js";
import { isCurrentDirectoryConfig, loadConfig } from "../../src/config.js";

const FILE = "https://file.test/mcp";
const ENV = "https://env.test/mcp";
const FLAG = "https://flag.test/mcp";
const PROFILE = "https://profile.test/mcp";

describe("urlFor", () => {
  it.each([
    ["flag", { flag: FLAG, env: ENV, file: FILE }, FLAG],
    ["flag", { env: ENV, file: FILE }, DEFAULT_MCP_URL],
    ["flag", { file: FILE }, DEFAULT_MCP_URL],
    ["env", { flag: FLAG, env: ENV, file: FILE }, FLAG],
    ["env", { env: ENV, file: FILE }, ENV],
    ["env", { file: FILE }, DEFAULT_MCP_URL],
    ["env", { flag: "", env: "", file: FILE }, DEFAULT_MCP_URL],
    ["oauth", { flag: FLAG, profile: PROFILE, env: ENV, file: FILE }, FLAG],
    ["oauth", { profile: PROFILE, env: ENV, file: FILE }, PROFILE],
    ["config", { flag: FLAG, file: FILE, env: ENV }, FLAG],
    ["config", { file: FILE, env: ENV }, FILE],
    ["config", { env: ENV }, DEFAULT_MCP_URL],
  ] as const)("%s with %j goes to %s", (origin, urls, want) => {
    expect(urlFor(origin, urls)).toBe(want);
  });

  it("never sends a typed --api-key or a file api_key to KAGURA_MCP_URL", () => {
    expect(urlFor("flag", { env: ENV })).toBe(DEFAULT_MCP_URL);
    expect(urlFor("config", { env: ENV })).toBe(DEFAULT_MCP_URL);
    expect(urlFor("config", { file: FILE, env: ENV })).toBe(FILE);
  });
});

describe("configCredential and mcpClientOptions", () => {
  it("lend a file's api_key with that file's own mcp_url", () => {
    expect(configCredential({ api_key: "k", mcp_url: FILE })).toEqual({ apiKey: "k", mcpUrl: FILE });
    expect(mcpClientOptions({ api_key: "k", mcp_url: FILE })).toEqual({ apiKey: "k", mcpUrl: FILE });
    expect(mcpClientOptions({ api_key: "k" })).toEqual({ apiKey: "k" });
  });

  it("read a blank mcp_url as none, so the file's key goes to the default", () => {
    expect(configCredential({ api_key: "k", mcp_url: "  " })).toEqual({ apiKey: "k", mcpUrl: null });
    expect(mcpClientOptions({ api_key: "k", mcp_url: "  " })).toEqual({ apiKey: "k" });
  });

  it.each([{ mcp_url: FILE }, { api_key: "", mcp_url: FILE }, { api_key: " \t ", mcp_url: FILE }, { api_key: 5, mcp_url: FILE }])(
    "lend nothing, the mcp_url included, for %j",
    (config) => {
      expect(configCredential(config as never)).toBeNull();
      expect(mcpClientOptions(config as never)).toEqual({});
    },
  );

  it("lend nothing from the config built from the environment", () => {
    const config = loadConfig({ cwd: "/nonexistent-cwd", home: "/nonexistent-home", env: { KAGURA_API_KEY: "k" } });
    expect(configCredential(config)).toBeNull();
    expect(configMcpUrl(config)).toBeNull();
  });
});

describe("unusedConfigUrlNotice", () => {
  it("says nothing without a file URL, for the file's own key, or for the same URL", () => {
    expect(unusedConfigUrlNotice(".kagura.json", null, "env", DEFAULT_MCP_URL)).toBeNull();
    expect(unusedConfigUrlNotice(".kagura.json", FILE, "config", DEFAULT_MCP_URL)).toBeNull();
    expect(unusedConfigUrlNotice(".kagura.json", `${ENV}/`, "env", ENV)).toBeNull();
  });

  it("is one line naming both URLs and the remedy for each credential", () => {
    const env = unusedConfigUrlNotice("./.kagura.json", FILE, "env", `${ENV}/`)!;
    expect(env).toBe(
      `Note: the mcp_url in ./.kagura.json (${FILE}) was not used: it goes only with an api_key in that same ` +
        `file, and KAGURA_API_KEY was sent to ${ENV}. To use that server, set KAGURA_MCP_URL to that server's ` +
        "URL to send KAGURA_API_KEY there, or put that server's api_key in ./.kagura.json.",
    );
    expect(unusedConfigUrlNotice(".kagura.json", FILE, "oauth", PROFILE)).toContain(
      "kagura-memory auth login --server with that server's URL",
    );
    expect(unusedConfigUrlNotice(".kagura.json", FILE, "flag", DEFAULT_MCP_URL)).toContain(
      "pass --mcp-url with that server's URL to send --api-key there",
    );
    for (const origin of ["env", "oauth", "flag"] as const) {
      expect(unusedConfigUrlNotice(".kagura.json", FILE, origin, DEFAULT_MCP_URL)).not.toContain("\n");
    }
  });
});

describe("noteUnusedConfigUrl", () => {
  const envAuth: ResolvedAuth = { kind: "static", apiKey: "secret-key", mcpUrl: DEFAULT_MCP_URL, source: "env" };

  it("prints once per run, never the key", () => {
    const err: string[] = [];
    const deps = { writeError: (line: string) => err.push(line) };
    noteUnusedConfigUrl(deps, { mcp_url: FILE }, envAuth);
    noteUnusedConfigUrl(deps, { mcp_url: FILE }, envAuth);
    expect(err).toHaveLength(1);
    expect(err[0]).not.toContain("secret-key");
    // Another run prints its own.
    const other: string[] = [];
    noteUnusedConfigUrl({ writeError: (line: string) => other.push(line) }, { mcp_url: FILE }, envAuth);
    expect(other).toHaveLength(1);
  });

  it("is silent for the file's own key", () => {
    const err: string[] = [];
    const own: ResolvedAuth = { kind: "static", apiKey: "k", mcpUrl: FILE, source: "config" };
    noteUnusedConfigUrl({ writeError: (line: string) => err.push(line) }, { api_key: "k", mcp_url: FILE }, own);
    expect(err).toEqual([]);
  });
});

describe("typedSecretRefusal", () => {
  /** A config read by the loader from `where`, as the CLI reads one. */
  function read(where: "cwd" | "home" | "cwd-is-home", content: Record<string, string>) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kagura-typed-unit-"));
    const home = path.join(root, "home");
    const cwd = where === "cwd-is-home" ? home : path.join(root, "repo");
    fs.mkdirSync(home);
    fs.mkdirSync(cwd, { recursive: true });
    fs.writeFileSync(path.join(where === "home" ? home : cwd, ".kagura.json"), JSON.stringify(content));
    try {
      return loadConfig({ cwd, home, env: {} });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  }
  const fileAuth: ResolvedAuth = { kind: "static", apiKey: "k", mcpUrl: FILE, source: "config" };

  it("marks only a file read from a current directory that is not home", () => {
    expect(isCurrentDirectoryConfig(read("cwd", { api_key: "k" }))).toBe(true);
    expect(isCurrentDirectoryConfig(read("home", { api_key: "k" }))).toBe(false);
    expect(isCurrentDirectoryConfig(read("cwd-is-home", { api_key: "k" }))).toBe(false);
    expect(isCurrentDirectoryConfig({ api_key: "k" })).toBe(false);
    expect(isCurrentDirectoryConfig(loadConfig({ cwd: os.tmpdir(), home: os.tmpdir(), env: {} }))).toBe(false);
  });

  it.each(["win32", "darwin"])("reads home with another case as home on %s", (platform) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "kagura-typed-case-"));
    const cwd = path.join(root, "Home");
    fs.mkdirSync(cwd);
    fs.writeFileSync(path.join(cwd, ".kagura.json"), JSON.stringify({ api_key: "k" }));
    const real = process.platform;
    Object.defineProperty(process, "platform", { value: platform });
    try {
      // `home` differs from the working directory only in case.
      expect(isCurrentDirectoryConfig(loadConfig({ cwd, home: path.join(root, "home"), env: {} }))).toBe(false);
    } finally {
      Object.defineProperty(process, "platform", { value: real });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses the cwd file's own key with that file's mcp_url, naming the file and its URL once", () => {
    const message = typedSecretRefusal(read("cwd", { api_key: "k", mcp_url: FILE }), fileAuth, "the resource key (-k)");
    expect(message).toBe(
      `the resource key (-k) was not sent: the server it would go to, ${FILE}, comes from the mcp_url in ` +
        "./.kagura.json in the current directory, and a value typed for this command goes only to a server " +
        "you name. To send it there, pass --mcp-url with that server's URL.",
    );
    expect(message!.split(FILE)).toHaveLength(2);
  });

  it.each([
    ["the home file", read("home", { api_key: "k", mcp_url: FILE }), fileAuth],
    ["the home file read from home", read("cwd-is-home", { api_key: "k", mcp_url: FILE }), fileAuth],
    ["a cwd file with no mcp_url", read("cwd", { api_key: "k" }), { ...fileAuth, mcpUrl: DEFAULT_MCP_URL }],
    ["a cwd file with a blank mcp_url", read("cwd", { api_key: "k", mcp_url: "  " }), fileAuth],
    ["a cwd file naming the default", read("cwd", { api_key: "k", mcp_url: `${DEFAULT_MCP_URL}/` }), fileAuth],
    [
      "KAGURA_API_KEY beside a cwd mcp_url",
      read("cwd", { mcp_url: FILE }),
      { kind: "static", apiKey: "e", mcpUrl: ENV, source: "env" } as ResolvedAuth,
    ],
    [
      "an explicit key beside a cwd file",
      read("cwd", { api_key: "k", mcp_url: FILE }),
      { kind: "static", apiKey: "x", mcpUrl: FLAG, source: "explicit" } as ResolvedAuth,
    ],
  ] as const)("lets %s through", (_name, config, auth) => {
    expect(typedSecretRefusal(config, auth, "the resource key (-k)")).toBeNull();
  });

  it("shows a file URL that is not a plain http(s) URL as such", () => {
    const message = typedSecretRefusal(
      read("cwd", { api_key: "k", mcp_url: "https://x.test/mcp;rm" }),
      fileAuth,
      "the secret's value",
    );
    expect(message).toContain("(a value that is not a plain http(s) URL)");
    expect(message).not.toContain(";rm");
  });
});
