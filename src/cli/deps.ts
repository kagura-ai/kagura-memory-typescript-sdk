/**
 * The `kagura-memory` bin's real dependencies, wired for {@link runCli}.
 *
 * Kept apart from `cli.ts` (which only runs it) so a test can drive the
 * bin exactly as it ships, swapping only the I/O it captures and the
 * global `fetch` it records.
 */

import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { constants } from "node:os";
import * as readline from "node:readline/promises";

import { login } from "../auth/login.js";
import { refreshProfile } from "../auth/refresh.js";
import { resolveAuth } from "../auth/resolve.js";
import type { ResolvedAuth } from "../auth/types.js";
import { KaguraClient } from "../client.js";
import { loadConfig, type KaguraConfig } from "../config.js";
import { FilesClient } from "../filesClient.js";
import { MemoryClient } from "../memoryClient.js";
import { ResourceClient } from "../resourceClient.js";
import { type KaguraRestClient, restClientFromAuth } from "../restBase.js";
import { SecretClient } from "../secrets/client.js";
import { WorkspaceClient } from "../workspaceClient.js";
import { noteUnusedConfigUrl } from "./credentialUrl.js";
import { execAttached, execFile, which } from "./exec.js";
import { openBrowser } from "./openBrowser.js";
import type { CliDeps } from "./run.js";

async function confirm(question: string): Promise<boolean> {
  // A non-interactive stdin (CI, a pipe) must not hang waiting for input
  // that will never arrive; treat it as a decline and let --yes be the
  // explicit opt-in.
  if (!process.stdin.isTTY) {
    process.stderr.write("Refusing to prompt on a non-interactive stdin. Re-run with --yes.\n");
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  try {
    const answer = await rl.question(`${question} [y/N] `);
    return /^y(es)?$/i.test(answer.trim());
  } finally {
    rl.close();
  }
}

/** The config the chain would read, or null when it cannot be read (the chain reports that itself). */
function configOrNull(): KaguraConfig | null {
  try {
    return loadConfig();
  } catch {
    return null;
  }
}

/**
 * The deps `cli.ts` runs the bin with. `overrides` replace single entries
 * (a test's captured output, a fake PATH); the REST clients built here
 * report through the result's own `writeError`.
 */
export function productionDeps(overrides: Partial<CliDeps> = {}): CliDeps {
  const deps: CliDeps = {
    write: (line) => {
      process.stdout.write(`${line}\n`);
    },
    writeError: (line) => {
      process.stderr.write(`${line}\n`);
    },
    confirm,
    openBrowser,
    which,
    execFile,
    execAttached: (file, argv) => execAttached(file, argv),
    stdinIsTty: () => Boolean(process.stdin.isTTY),
    login,
    refresh: refreshProfile,
    loadConfig,
    makeClient: (options) => new KaguraClient(options),
    resolveAuth,
    makeFilesClient: (auth, workspaceIdHint) => restClient(FilesClient, auth, workspaceIdHint),
    makeResourceClient: (auth) => restClient(ResourceClient, auth),
    makeSecretClient: () => restClient(SecretClient, undefined),
    makeMemoryClient: (auth) => restClient(MemoryClient, auth),
    makeWorkspaceClient: (auth, workspaceIdHint) => restClient(WorkspaceClient, auth, workspaceIdHint),
    isTty: () => Boolean(process.stdout.isTTY),
    readStdin: (options) => {
      // A terminal stdin would block forever waiting for input that is not
      // coming; treat it as "nothing piped in".
      if (process.stdin.isTTY) return null;
      try {
        return readFileSync(0, "utf-8");
      } catch (e) {
        if (options?.throwOnError === true) throw e;
        return null;
      }
    },
    spawnChild: (command, argv, extraEnv, unset) =>
      new Promise((resolve) => {
        const childEnv: NodeJS.ProcessEnv = { ...process.env, ...extraEnv };
        // Remove before spawning, not after: the child inherits a snapshot.
        for (const name of unset) delete childEnv[name];
        const child = spawn(command, argv, { stdio: "inherit", env: childEnv });
        child.on("error", (e) => {
          // 127 is the shell's "command not found", which is what this is.
          process.stderr.write(`Error: cannot run ${command}: ${e.message}\n`);
          resolve(127);
        });
        // A child killed by a signal has no numeric code; 128+n is the shell
        // convention and keeps "it died" distinguishable from "it exited 0".
        child.on("close", (code, signal) =>
          resolve(code ?? (signal === null ? 1 : 128 + (constants.signals[signal] ?? 0))),
        );
      }),
    ...overrides,
  };

  /**
   * A REST client from the credential a command resolved, or, given none,
   * from the chain run afresh.
   *
   * The chain (env > OAuth profile > .kagura.json) stamps the MCP URL the
   * chosen branch belongs to, as `fromMcpUrl` does: each credential with
   * its own URL, which is what Python does and why an OAuth profile bound
   * to a non-default server still reaches the right host. A `.kagura.json`
   * `mcp_url` it passes over is named once on stderr.
   */
  function restClient<T extends typeof KaguraRestClient>(
    Client: T,
    auth: ResolvedAuth | undefined,
    workspaceIdHint: string | null = null,
  ): InstanceType<T> {
    if (auth === undefined) {
      const resolved = resolveAuth({});
      noteUnusedConfigUrl(deps, configOrNull(), resolved);
      return restClientFromAuth(Client, resolved);
    }
    return restClientFromAuth(Client, auth, { workspaceIdHint });
  }

  return deps;
}
