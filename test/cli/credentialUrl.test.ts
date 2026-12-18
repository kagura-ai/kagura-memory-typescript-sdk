/**
 * The pairing rule of `src/cli/credentialUrl.ts`, one function at a time.
 * The table across every client path is `test/credentialUrlPairing.test.ts`.
 */
import { describe, expect, it } from "vitest";

import { configCredential, DEFAULT_MCP_URL } from "../../src/auth/resolve.js";
import type { ResolvedAuth } from "../../src/auth/types.js";
import {
  configMcpUrl,
  mcpClientOptions,
  noteUnusedConfigUrl,
  unusedConfigUrlNotice,
  urlFor,
} from "../../src/cli/credentialUrl.js";
import { loadConfig } from "../../src/config.js";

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
