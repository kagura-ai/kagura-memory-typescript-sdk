import { describe, it, expect } from "vitest";
import { ROOT_COMMANDS, runCli, type CliDeps } from "../../src/cli/run.js";
import { isGroup, type Command, type CommandGroup } from "../../src/cli/command.js";
import { terminalText } from "../pythonDumpHarness.js";
import oracle from "./pythonHelp044.json" with { type: "json" };
import exceptions from "./typescriptHelp111.json" with { type: "json" };

function registered(): Map<string, Command | CommandGroup> {
  const root: CommandGroup = { summary: "", commands: ROOT_COMMANDS };
  const result = new Map<string, Command | CommandGroup>();
  function walk(entry: Command | CommandGroup, path: string) {
    result.set(path, entry);
    if (isGroup(entry)) for (const [name, child] of Object.entries(entry.commands)) walk(child, `${path} ${name}`.trim());
  }
  walk(root, "");
  return result;
}

/**
 * Commands newer than Python 0.44.0, so absent from its oracle: each one's
 * complete output is fixed in the exception fixture instead
 * (docs/cli-help-differences.md). `workspace list` is the Python CLI
 * 0.49.0's (#154); `restore` follows memory-cloud v0.208.0 (#181);
 * `measure list` and `measure metrics` v0.225.0 (memory-cloud#3344).
 */
const NEWER_THAN_ORACLE = ["measure list", "measure metrics", "restore", "workspace list"];

/**
 * Option ranges changed after Python 0.44.0, by `<command> <option name>`:
 * recall's `--max-chars` takes 2000 from memory-cloud v0.202.0 (#178).
 */
const RANGES_NEWER_THAN_ORACLE: Record<string, { min: number; max: number; integer: boolean }> = {
  "recall max_chars": { min: 2000, max: 100000, integer: true },
};

describe("every CLI help page against Python 0.44.0 / Click 8.3.3 (#111)", () => {
  const commands = registered();
  it("covers every registered command and every documented exception", () => {
    const supported = oracle.filter(page => page.path !== "ingest").map(page => page.path);
    expect([...commands.keys()].sort()).toEqual([...supported, ...NEWER_THAN_ORACLE].sort());
    expect(Object.keys(exceptions).every(path => commands.has(path))).toBe(true);
  });

  it.each(NEWER_THAN_ORACLE)("%s --help (newer than the oracle)", async path => {
    const out: string[] = [];
    const code = await runCli([...path.split(" "), "--help"], {
      write: (s: string) => out.push(s), writeError: () => {},
    } as unknown as CliDeps);
    expect(code).toBe(0);
    expect(oracle.some(page => page.path === path)).toBe(false);
    expect(terminalText(out)).toBe((exceptions as Record<string, string>)[path]);
  });

  it.each(oracle.filter(page => page.path !== "ingest"))("$path --help", async page => {
    const out: string[] = [], err: string[] = [];
    const code = await runCli([...page.path.split(" ").filter(Boolean), "--help"], {
      write: (s: string) => out.push(s), writeError: (s: string) => err.push(s),
    } as unknown as CliDeps);
    expect(code).toBe(0);
    expect(err).toEqual([]);
    // Remaining command-surface differences are enumerated in docs/cli-help-differences.md.
    const exception = (exceptions as Record<string, string>)[page.path];
    if (exception !== undefined) expect(exception).not.toBe(page.binStdout);
    expect(terminalText(out)).toBe(exception ?? page.binStdout);

    const entry = commands.get(page.path)!;
    if (isGroup(entry)) return;
    for (const oracleOption of page.options.filter(option => option.range !== null)) {
      const newer = RANGES_NEWER_THAN_ORACLE[`${page.path} ${oracleOption.name}`];
      const option = newer === undefined ? oracleOption : { ...oracleOption, range: newer };
      const flag = entry.spec.flags.find(flag => option.forms.includes(`--${flag.name}`) ||
        (flag.short !== undefined && option.forms.includes(`-${flag.short}`)));
      expect(flag, option.name).toBeDefined();
      // Click uses an implicit IntRange for count, but hides it in help.
      if (flag?.type === "count") continue;
      expect(flag?.range, option.name).toMatchObject({
        min: option.range!.min ?? Number.NEGATIVE_INFINITY,
        max: option.range!.max ?? Number.POSITIVE_INFINITY,
      });
      expect(flag?.range?.integer === true).toBe(option.range!.integer);
    }
  });
});
