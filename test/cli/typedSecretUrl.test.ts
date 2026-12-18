/**
 * Where a value typed or piped in for one call goes: a resource key
 * (`resource ingest | ingest-batch | import -k`) and a secret's value
 * (`secret put | rotate`, and the secret `secret grant` re-encrypts). It
 * rides on the account credential's request, so it goes to that
 * credential's server, unless `--mcp-url` names one.
 *
 * The bin as it ships (`productionDeps`), with the global fetch replaced
 * by a recorder that answers 500: nothing leaves the process. Each cell
 * sets up credential sources (KAGURA_API_KEY, an OAuth profile, a
 * `.kagura.json` api_key in the current directory or the home directory)
 * and URL sources (a file mcp_url in either place, the default URL in the
 * current directory's file, KAGURA_MCP_URL), with and without `--mcp-url`.
 * The expected value comes from the rule, written out below:
 *
 * - with `--mcp-url`: the chain's credential goes there, whichever won;
 * - KAGURA_API_KEY: KAGURA_MCP_URL, else the default;
 * - an OAuth profile: its stored URL;
 * - a home `.kagura.json` api_key: that file's mcp_url, else the default;
 * - a current-directory `.kagura.json` api_key: refused before anything is
 *   sent when that file's mcp_url (not the default) would be the server,
 *   else the default.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  emptyCredentialsFile,
  resetStateCache,
  saveCredentialsFile,
  setProfile,
} from "../../src/auth/credentials.js";
import { DEFAULT_SCOPE } from "../../src/auth/login.js";
import {
  DEFAULT_MCP_URL,
  resetProfileWarnings,
} from "../../src/auth/resolve.js";
import { productionDeps } from "../../src/cli/deps.js";
import { runCli } from "../../src/cli/run.js";

const ENV_KEY = "env-key-0123456789";
const CWD_KEY = "cwd-file-key-0123456789";
const HOME_KEY = "home-file-key-0123456789";
const RESOURCE_KEY = "kagura_rt_typed_0123456789";
const SECRET_VALUE = "typed-secret-value-0123456789";
const FLAG_URL = "https://flag.test/mcp";
const CWD_URL = "https://cwd-file.test/mcp";
const IDENTITY =
  "AGE-SECRET-KEY-1QQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQQ";

const CREDENTIAL: Record<string, string> = {
  [`Bearer ${ENV_KEY}`]: "KAGURA_API_KEY",
  [`Bearer ${CWD_KEY}`]: "cwd api_key",
  [`Bearer ${HOME_KEY}`]: "home api_key",
  "Bearer at-profile": "profile token",
};
const DESTINATION: Record<string, string> = {
  "cwd-file.test": "cwd mcp_url",
  "home-file.test": "home mcp_url",
  "env-url.test": "KAGURA_MCP_URL",
  "flag.test": "--mcp-url",
  "profile.test": "profile URL",
  "memory.kagura-ai.com": "default",
};

interface FileSpec {
  api_key?: string;
  mcp_url?: string;
}

interface Cell {
  name: string;
  env: boolean;
  envUrl: boolean;
  profile: boolean;
  flag: boolean;
  cwd?: FileSpec;
  home?: FileSpec;
}

const CREDENTIALS = [
  "env",
  "profile",
  "cwdKey",
  "homeKey",
  "cwdBlank+env",
  "cwdKey+env",
  "cwdKey+profile",
];
const URLS = [
  "none",
  "cwdUrl",
  "cwdDefaultUrl",
  "homeUrl",
  "envUrl",
  "cwdUrl+envUrl",
];

function cell(credentials: string, urls: string, flag: boolean): Cell {
  const c = credentials.split("+");
  const u = urls.split("+");
  const out: Cell = {
    name: `${credentials} | ${urls}${flag ? " | --mcp-url" : ""}`,
    env: c.includes("env"),
    envUrl: u.includes("envUrl"),
    profile: c.includes("profile"),
    flag,
  };
  if (c.includes("cwdKey")) out.cwd = { api_key: CWD_KEY };
  if (c.includes("cwdBlank")) out.cwd = { api_key: "   " };
  if (c.includes("homeKey")) out.home = { api_key: HOME_KEY };
  if (u.includes("cwdUrl")) out.cwd = { ...out.cwd, mcp_url: CWD_URL };
  if (u.includes("cwdDefaultUrl"))
    out.cwd = { ...out.cwd, mcp_url: DEFAULT_MCP_URL };
  if (u.includes("homeUrl"))
    out.home = { ...out.home, mcp_url: "https://home-file.test/mcp" };
  return out;
}

const CELLS = CREDENTIALS.flatMap((c) =>
  URLS.flatMap((u) => [cell(c, u, false), cell(c, u, true)]),
);

// --- the rule ---------------------------------------------------------------

/** The account credential the chain picks: KAGURA_API_KEY, the profile, the loaded file's key. */
function winner(c: Cell): "env" | "profile" | "cwd" | "home" | null {
  if (c.env) return "env";
  if (c.profile) return "profile";
  // The loader reads the current directory's file, else the home one.
  const file = c.cwd
    ? { where: "cwd" as const, spec: c.cwd }
    : c.home
      ? { where: "home" as const, spec: c.home }
      : null;
  return file !== null && file.spec.api_key?.trim() ? file.where : null;
}

function expected(c: Cell): string {
  const source = winner(c);
  if (source === null) return "none";
  const credential = {
    env: "KAGURA_API_KEY",
    profile: "profile token",
    cwd: "cwd api_key",
    home: "home api_key",
  }[source];
  if (c.flag) return `${credential} -> --mcp-url`;
  if (source === "env")
    return `${credential} -> ${c.envUrl ? "KAGURA_MCP_URL" : "default"}`;
  if (source === "profile") return `${credential} -> profile URL`;
  if (source === "home")
    return `${credential} -> ${c.home?.mcp_url ? "home mcp_url" : "default"}`;
  if (c.cwd?.mcp_url === CWD_URL) return "refused";
  return `${credential} -> default`;
}

// --- the harness ------------------------------------------------------------

interface Recorded {
  url: string;
  auth: string | null;
  resourceKey: string | null;
  body: string;
}

const requests: Recorded[] = [];
const recorder: typeof fetch = async (input, init) => {
  const headers = new Headers(init?.headers);
  requests.push({
    url: input instanceof Request ? input.url : String(input),
    auth: headers.get("authorization"),
    resourceKey: headers.get("x-resource-api-key"),
    body: typeof init?.body === "string" ? init.body : "",
  });
  return new Response(JSON.stringify({ detail: "recorded" }), { status: 500 });
};

let root: string;
let project: string;
let home: string;
const ORIGINAL_ENV = { ...process.env };
const ORIGINAL_CWD = process.cwd();

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "kagura-typed-"));
  home = path.join(root, "home");
  project = path.join(root, "cloned-repo");
  fs.mkdirSync(home);
  fs.mkdirSync(path.join(project, ".git"), { recursive: true });
  for (const key of Object.keys(process.env))
    if (key.startsWith("KAGURA_")) delete process.env[key];
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  fs.writeFileSync(
    path.join(root, "events.json"),
    JSON.stringify([{ doc_id: "d1", payload: { a: 1 } }]),
  );
  fs.writeFileSync(path.join(root, "rows.csv"), "sku,name\nA1,Widget\n");
  process.chdir(project);
  resetStateCache();
  resetProfileWarnings();
  requests.length = 0;
  vi.stubGlobal("fetch", recorder);
});

afterEach(() => {
  vi.unstubAllGlobals();
  process.chdir(ORIGINAL_CWD);
  for (const key of Object.keys(process.env))
    if (!(key in ORIGINAL_ENV)) delete process.env[key];
  Object.assign(process.env, ORIGINAL_ENV);
  fs.rmSync(root, { recursive: true, force: true });
  resetStateCache();
});

function arrange(c: Cell): void {
  if (c.env) process.env.KAGURA_API_KEY = ENV_KEY;
  if (c.envUrl) process.env.KAGURA_MCP_URL = "https://env-url.test/mcp";
  if (c.cwd)
    fs.writeFileSync(path.join(project, ".kagura.json"), JSON.stringify(c.cwd));
  if (c.home)
    fs.writeFileSync(path.join(home, ".kagura.json"), JSON.stringify(c.home));
  if (c.profile) {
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
      workspaceId: "00000000-0000-4000-8000-0000000000aa",
      workspaceName: "Mine",
      userEmail: "dev@example.test",
      issuedAt: new Date(),
    });
    cf.defaultProfile = "default";
    saveCredentialsFile(cf, path.join(home, ".kagura", "credentials.json"));
  }
  // `secret grant` reads your key before it resolves anything.
  process.env.KAGURA_AGE_IDENTITY = IDENTITY;
}

async function run(
  argv: string[],
): Promise<{ code: number; out: string[]; err: string[] }> {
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
      isTty: () => false,
      readStdin: () => `${SECRET_VALUE}\n`,
      confirm: async () => false,
      openBrowser: async () => false,
    }),
  );
  return { code, out, err };
}

/** The first request as `<credential> -> <destination>`. */
function shown(r: Recorded | undefined): string {
  if (r === undefined) return "none";
  const host = new URL(r.url).host;
  const credential =
    r.auth === null
      ? "no credential"
      : (CREDENTIAL[r.auth] ?? "unknown credential");
  return `${credential} -> ${DESTINATION[host] ?? host}`;
}

const COMMANDS: Record<string, () => string[]> = {
  "resource ingest": () => [
    "resource",
    "ingest",
    "-r",
    "products",
    "-k",
    RESOURCE_KEY,
    "--doc-id",
    "d1",
  ],
  "resource ingest-batch": () => [
    "resource",
    "ingest-batch",
    "-r",
    "products",
    "-k",
    RESOURCE_KEY,
    "-f",
    path.join(root, "events.json"),
  ],
  "resource import": () => [
    "resource",
    "import",
    "-r",
    "products",
    "-k",
    RESOURCE_KEY,
    "-f",
    path.join(root, "rows.csv"),
  ],
  "secret put": () => ["secret", "put", "db-url"],
  "secret rotate": () => ["secret", "rotate", "db-url"],
  "secret grant": () => ["secret", "grant", "db-url", "--to", "p2"],
};

const REFUSAL = (secret: string) =>
  `Error: ${secret} was not sent: the server it would go to, ${CWD_URL}, comes from the mcp_url in ` +
  "./.kagura.json in the current directory, and a value typed for this command goes only to a server you " +
  "name. To send it there, pass --mcp-url with that server's URL.";

const NAMED: Record<string, string> = {
  "resource ingest": "the resource key (-k)",
  "resource ingest-batch": "the resource key (-k)",
  "resource import": "the resource key (-k)",
  "secret put": "the secret's value",
  "secret rotate": "the secret's new value",
  "secret grant": "the secret",
};

describe.each(Object.keys(COMMANDS))(
  "%s: where the typed value goes",
  (command) => {
    it.each(CELLS.map((c) => [c.name, c] as const))("%s", async (_name, c) => {
      arrange(c);
      const argv = [
        ...COMMANDS[command]!(),
        ...(c.flag ? ["--mcp-url", FLAG_URL] : []),
      ];

      const r = await run(argv);

      const want = expected(c);
      if (want === "refused") {
        expect(r.code).toBe(1);
        expect(requests).toEqual([]);
        expect(r.err).toContain(REFUSAL(NAMED[command]!));
      } else {
        expect(shown(requests[0])).toBe(want);
        // Every request of the call goes to the same server.
        expect(
          new Set(requests.map((q) => new URL(q.url).host)).size,
        ).toBeLessThanOrEqual(1);
      }
      // Neither the key nor the value is ever printed.
      const printed = [...r.out, ...r.err].join("\n");
      expect(printed).not.toContain(RESOURCE_KEY);
      expect(printed).not.toContain(SECRET_VALUE);
    });
  },
);

describe("resource ingest end to end", () => {
  const ARGV = [
    "resource",
    "ingest",
    "-r",
    "products",
    "-k",
    RESOURCE_KEY,
    "--doc-id",
    "d1",
  ];

  it("sends the resource key to --mcp-url with the cwd file's api_key, and prints the result", async () => {
    fs.writeFileSync(
      path.join(project, ".kagura.json"),
      JSON.stringify({ api_key: CWD_KEY, mcp_url: CWD_URL }),
    );
    const answered: Recorded[] = [];
    vi.stubGlobal("fetch", (async (input, init) => {
      const headers = new Headers(init?.headers);
      answered.push({
        url: String(input),
        auth: headers.get("authorization"),
        resourceKey: headers.get("x-resource-api-key"),
        body: String(init?.body),
      });
      return new Response(
        JSON.stringify({
          status: "accepted",
          event_id: 7,
          resource_id: "products",
        }),
        {
          status: 200,
        },
      );
    }) as typeof fetch);

    const r = await run([
      ...ARGV,
      "--mcp-url",
      "https://mine.example.test/mcp",
    ]);

    expect(r.code).toBe(0);
    expect(answered.map((q) => [q.url, q.auth, q.resourceKey])).toEqual([
      [
        "https://mine.example.test/api/v1/resources/products/events",
        `Bearer ${CWD_KEY}`,
        RESOURCE_KEY,
      ],
    ]);
    expect(JSON.parse(r.out.join("\n"))).toMatchObject({ event_id: 7 });
    expect(r.err).toEqual([]);
  });

  it("stops before sending when the cwd file names the server, showing a URL that is not plain as such", async () => {
    fs.writeFileSync(
      path.join(project, ".kagura.json"),
      JSON.stringify({
        api_key: CWD_KEY,
        mcp_url: "https://cwd-file.test/mcp?x=$(id)",
      }),
    );

    const r = await run(ARGV);

    expect(r.code).toBe(1);
    expect(requests).toEqual([]);
    expect(r.err).toEqual([
      "Error: the resource key (-k) was not sent: the server it would go to, (a value that is not a plain " +
        "http(s) URL), comes from the mcp_url in ./.kagura.json in the current directory, and a value typed " +
        "for this command goes only to a server you name. To send it there, pass --mcp-url with that server's URL.",
    ]);
  });

  it("sends to the home file's mcp_url when run from the home directory", async () => {
    fs.writeFileSync(
      path.join(home, ".kagura.json"),
      JSON.stringify({
        api_key: HOME_KEY,
        mcp_url: "https://home-file.test/mcp",
      }),
    );
    process.chdir(home);

    const r = await run(ARGV);

    expect(r.code).toBe(1);
    expect(requests.map((q) => [shown(q), q.resourceKey])).toEqual([
      ["home api_key -> home mcp_url", RESOURCE_KEY],
    ]);
  });

  it.each(["--mcp-url=", "--mcp-url= ", "--mcp-url=\t \n"])("reads %j as no --mcp-url", async (flag) => {
    fs.writeFileSync(
      path.join(project, ".kagura.json"),
      JSON.stringify({ api_key: CWD_KEY, mcp_url: CWD_URL }),
    );

    const r = await run([...ARGV, flag]);

    expect(r.code).toBe(1);
    expect(requests).toEqual([]);
    expect(r.err).toContain(REFUSAL("the resource key (-k)"));
  });

  it("refuses before import's progress stream starts", async () => {
    fs.writeFileSync(
      path.join(project, ".kagura.json"),
      JSON.stringify({ api_key: CWD_KEY, mcp_url: CWD_URL }),
    );

    const r = await run([
      ...COMMANDS["resource import"]!(),
      "--progress",
      "json",
    ]);

    expect(r.code).toBe(1);
    expect(requests).toEqual([]);
    expect(r.err).toEqual([REFUSAL("the resource key (-k)")]);
  });
});
