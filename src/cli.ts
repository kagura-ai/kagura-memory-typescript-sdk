/**
 * `kagura-memory` bin — the thin shim around {@link runCli}.
 *
 * Everything testable lives in `cli/run.ts` behind injected dependencies,
 * wired for real in `cli/deps.ts`; this file holds only the process exit.
 */

import { productionDeps } from "./cli/deps.js";
import { runCli } from "./cli/run.js";

// A reader that closes stderr early (`… --progress json 2>&1 | head -1`)
// turns the next write into an asynchronous EPIPE 'error' event, and an
// unhandled one kills the process — mid-upload, over a progress line. The
// Python CLI swallows the same failure; any other stderr error still
// surfaces.
process.stderr.on("error", (e: NodeJS.ErrnoException) => {
  if (e.code !== "EPIPE") throw e;
});

const code = await runCli(process.argv.slice(2), productionDeps());

process.exitCode = code;
