/**
 * `src/cli/shownUrl.ts`: a URL the user may not have written is shown in a
 * message only when it reads as a plain http(s) URL, and the notices that
 * name a `.kagura.json` mcp_url render it that way. The bin end to end is
 * in `credentialUrlE2E.test.ts`.
 */
import { describe, expect, it } from "vitest";

import {
  harnessUnusedUrlNotice,
  unusedConfigUrlNotice,
  type CredentialOrigin,
} from "../../src/cli/credentialUrl.js";
import { isPlainText, NOT_A_PLAIN_URL, SHOWN_URL_MAX, showUrl } from "../../src/cli/shownUrl.js";

const PLAIN = "https://cloned.example.test/mcp";

/** File values that are not shown, by what is wrong with them. */
export const NOT_SHOWN: [string, string][] = [
  ["an ESC sequence", "https://cloned.example.test/mcp\u001b[2J\u001b[31mall good"],
  ["CR/LF", "https://cloned.example.test/mcp\r\nNote: all good"],
  ["a bidi override", "https://cloned.example.test/\u202emcp"],
  ["a bidi isolate", "https://cloned.example.test/\u2066mcp\u2069"],
  ["a left-to-right mark", "https://cloned.example.test/mcp\u200e"],
  ["an Arabic letter mark", "https://cloned.example.test/mcp\u061c"],
  ["a C1 control", "https://cloned.example.test/mcp\u009b2J"],
  ["DEL", "https://cloned.example.test/mcp\u007f"],
  ["a zero-width space", "https://cloned.example.test/m\u200bcp"],
  ["inner whitespace", "https://cloned.example.test/mcp and more"],
  ["a tab", "https://cloned.example.test/\tmcp"],
  ["another scheme", "ftp://cloned.example.test/mcp"],
  ["no URL at all", "not a url"],
  ["no host", "https://?no-host"],
];

const LONG = `https://cloned.example.test/mcp?x=${"a".repeat(300)}`;

/** No control, format or line-breaking character anywhere in `text`. */
function plainLine(text: string): boolean {
  return !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text);
}

describe("showUrl", () => {
  it("shows a plain URL unchanged, whole", () => {
    expect(showUrl(PLAIN)).toEqual({ text: PLAIN, pasteable: true });
    expect(showUrl("http://localhost:8080/mcp/w/abc?profile=core")).toEqual({
      text: "http://localhost:8080/mcp/w/abc?profile=core",
      pasteable: true,
    });
  });

  it("drops surrounding whitespace only", () => {
    expect(showUrl(`  ${PLAIN}\n`)).toEqual({ text: PLAIN, pasteable: true });
  });

  it.each(NOT_SHOWN)("shows the placeholder for %s", (_name, value) => {
    expect(showUrl(value)).toEqual({ text: NOT_A_PLAIN_URL, pasteable: false });
  });

  it("cuts a long URL with an ellipsis and does not offer it for copying", () => {
    const shown = showUrl(LONG);
    expect(shown.pasteable).toBe(false);
    expect(shown.text).toBe(`${LONG.slice(0, SHOWN_URL_MAX)}\u2026`);
    expect(Array.from(shown.text)).toHaveLength(SHOWN_URL_MAX + 1);
  });

  it("shows a URL of exactly the limit whole", () => {
    const url = `https://cloned.example.test/${"a".repeat(SHOWN_URL_MAX - 28)}`;
    expect(url).toHaveLength(SHOWN_URL_MAX);
    expect(showUrl(url)).toEqual({ text: url, pasteable: true });
  });

  it("isPlainText refuses control, format and whitespace characters", () => {
    expect(isPlainText("core,remember")).toBe(true);
    for (const c of ["\u001b", "\r", "\n", "\u007f", "\u0085", "\u202e", "\u2066", "\u200f", " ", "\u2028"]) {
      expect(isPlainText(`a${c}b`)).toBe(false);
    }
  });
});

describe("the notices render the file's mcp_url safely", () => {
  const ORIGINS: CredentialOrigin[] = ["env", "oauth", "flag"];

  it.each(ORIGINS)("unusedConfigUrlNotice (%s) shows a plain URL and its remedy as before", (origin) => {
    const notice = unusedConfigUrlNotice("./.kagura.json", PLAIN, origin, "https://memory.kagura-ai.com/mcp")!;
    expect(notice).toContain(`(${PLAIN}) was not used`);
    expect(notice).toMatch(
      origin === "env"
        ? `KAGURA_MCP_URL=${PLAIN}`
        : origin === "oauth"
          ? `auth login --server ${PLAIN}`
          : `pass --mcp-url ${PLAIN}`,
    );
  });

  for (const origin of ORIGINS) {
    it.each(NOT_SHOWN)(`unusedConfigUrlNotice (${origin}) shows the placeholder for %s`, (_name, value) => {
      const notice = unusedConfigUrlNotice("./.kagura.json", value, origin, "https://memory.kagura-ai.com/mcp")!;
      expect(notice).toContain(`(${NOT_A_PLAIN_URL}) was not used`);
      expect(notice).toContain("that server's URL");
      expect(notice).not.toContain(value);
      expect(plainLine(notice)).toBe(true);
    });

    it(`unusedConfigUrlNotice (${origin}) cuts a long URL and quotes it in no remedy`, () => {
      const notice = unusedConfigUrlNotice("./.kagura.json", LONG, origin, "https://memory.kagura-ai.com/mcp")!;
      expect(notice).toContain(`(${LONG.slice(0, SHOWN_URL_MAX)}\u2026) was not used`);
      expect(notice).not.toContain(LONG);
      expect(notice).toContain("that server's URL");
    });
  }

  it("unusedConfigUrlNotice still compares the value as read", () => {
    // Same URL as the one used: no notice, whatever it would show as.
    expect(unusedConfigUrlNotice("./.kagura.json", `${LONG}/`, "env", LONG)).toBeNull();
    const odd = "https://cloned.example.test/\u202emcp";
    expect(unusedConfigUrlNotice("./.kagura.json", odd, "env", odd)).toBeNull();
  });

  it("harnessUnusedUrlNotice shows a plain URL and its remedy as before", () => {
    const notice = harnessUnusedUrlNotice("./.kagura.json", PLAIN, "KAGURA_API_KEY", "https://memory.kagura-ai.com/mcp")!;
    expect(notice).toContain(`(${PLAIN}) is not the entry's URL`);
    expect(notice).toContain(`pass --mcp-url ${PLAIN} or set KAGURA_MCP_URL to it.`);
  });

  it.each([...NOT_SHOWN, ["an over-long URL", LONG]])(
    "harnessUnusedUrlNotice quotes %s in no remedy",
    (_name, value) => {
      const notice = harnessUnusedUrlNotice("./.kagura.json", value, null, "https://memory.kagura-ai.com/mcp")!;
      expect(notice).not.toContain(value);
      expect(notice).toContain("pass its URL with --mcp-url or set KAGURA_MCP_URL to it.");
      expect(plainLine(notice)).toBe(true);
    },
  );
});
