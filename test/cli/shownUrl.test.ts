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
import { isPlainText, NOT_A_PLAIN_URL, reportedUrl, SHOWN_URL_MAX, showUrl } from "../../src/cli/shownUrl.js";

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
  ["a $(...) in the path", "https://cloned.example.test/mcp/$(touch${IFS}x)"],
  ["a backtick", "https://cloned.example.test/mcp/`id`"],
  ["a ;", "https://cloned.example.test/mcp;id"],
  ["a &", "https://cloned.example.test/mcp?a=1&b=2"],
  ["a |", "https://cloned.example.test/mcp|id"],
  ["a <", "https://cloned.example.test/mcp<x"],
  ["a >", "https://cloned.example.test/mcp>x"],
  ["a single quote", "https://cloned.example.test/mcp'x"],
  ["a double quote", 'https://cloned.example.test/mcp"x'],
  ["a backslash", "https://cloned.example.test/mcp\\x"],
  ["a (", "https://cloned.example.test/mcp(x"],
  ["a )", "https://cloned.example.test/mcp)x"],
  ["a {", "https://cloned.example.test/mcp{x"],
  ["a }", "https://cloned.example.test/mcp}x"],
  ["a [ ] host", "http://[::1]:8080/mcp"],
  ["a *", "https://cloned.example.test/mcp*"],
  ["a !", "https://cloned.example.test/mcp!"],
  ["a user and password", "https://user:pass@cloned.example.test/mcp"],
  ["a user", "https://user@cloned.example.test/mcp"],
  ["an empty userinfo", "https://@cloned.example.test/mcp"],
];

/** Plain URLs that are shown as given. */
const SHOWN: string[] = [
  "https://cloned.example.test/mcp",
  "http://localhost:8080/mcp/w/00000000-0000-4000-8000-0000000000aa",
  "https://cloned.example.test/mcp?profile=full",
  "https://cloned.example.test/~user/mcp",
  "https://cloned.example.test/mcp#frag",
  "https://cloned.example.test/mcp%24%28x%29",
  "https://cloned.example.test/mcp/a@b",
];

const LONG = `https://cloned.example.test/mcp?x=${"a".repeat(300)}`;

/** No control, format or line-breaking character anywhere in `text`. */
function plainLine(text: string): boolean {
  return !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(text);
}

describe("showUrl", () => {
  it("shows a plain URL unchanged, whole", () => {
    expect(showUrl(PLAIN)).toBe(PLAIN);
    expect(showUrl("http://localhost:8080/mcp/w/abc?profile=core")).toBe("http://localhost:8080/mcp/w/abc?profile=core");
  });

  it.each(SHOWN)("shows %s unchanged", (url) => {
    expect(showUrl(url)).toBe(url);
    expect(reportedUrl(url)).toBe(url);
  });

  it("drops surrounding whitespace only", () => {
    expect(showUrl(`  ${PLAIN}\n`)).toBe(PLAIN);
  });

  it.each(NOT_SHOWN)("shows the placeholder for %s", (_name, value) => {
    expect(showUrl(value)).toBe(NOT_A_PLAIN_URL);
    expect(reportedUrl(value)).toBe(NOT_A_PLAIN_URL);
  });

  it("cuts a long URL with an ellipsis for a message, keeps it whole for a report", () => {
    const shown = showUrl(LONG);
    expect(shown).toBe(`${LONG.slice(0, SHOWN_URL_MAX)}\u2026`);
    expect(Array.from(shown)).toHaveLength(SHOWN_URL_MAX + 1);
    expect(reportedUrl(LONG)).toBe(LONG);
  });

  it("refuses a long URL whose shell syntax lies past the cut", () => {
    expect(showUrl(`${LONG}$(id)`)).toBe(NOT_A_PLAIN_URL);
  });

  it("shows a URL of exactly the limit whole", () => {
    const url = `https://cloned.example.test/${"a".repeat(SHOWN_URL_MAX - 28)}`;
    expect(url).toHaveLength(SHOWN_URL_MAX);
    expect(showUrl(url)).toBe(url);
  });

  it("isPlainText refuses control, format and whitespace characters", () => {
    expect(isPlainText("core,remember")).toBe(true);
    for (const c of ["\u001b", "\r", "\n", "\u007f", "\u0085", "\u202e", "\u2066", "\u200f", " ", "\u2028"]) {
      expect(isPlainText(`a${c}b`)).toBe(false);
    }
  });
});

/** True when `url` follows a flag or an assignment anywhere in `text`. */
function afterFlagOrAssignment(text: string, url: string): boolean {
  const at = (needle: string) => text.includes(needle);
  return (
    at(`--mcp-url ${url}`) ||
    at(`--mcp-url=${url}`) ||
    at(`--server ${url}`) ||
    at(`--server=${url}`) ||
    at(`=${url}`) ||
    at(`for ${url}`)
  );
}

describe("the notices render the file's mcp_url safely", () => {
  const ORIGINS: CredentialOrigin[] = ["env", "oauth", "flag"];
  const REMEDY: Record<string, string> = {
    env: "set KAGURA_MCP_URL to that server's URL to send KAGURA_API_KEY there",
    oauth: "kagura-memory auth login --server with that server's URL",
    flag: "pass --mcp-url with that server's URL to send --api-key there",
  };

  it.each(ORIGINS)("unusedConfigUrlNotice (%s) shows a plain URL once, and not in its remedy", (origin) => {
    const notice = unusedConfigUrlNotice("./.kagura.json", PLAIN, origin, "https://memory.kagura-ai.com/mcp")!;
    expect(notice).toContain(`(${PLAIN}) was not used`);
    expect(notice.split(PLAIN)).toHaveLength(2);
    expect(notice).toContain(REMEDY[origin]);
    expect(afterFlagOrAssignment(notice, PLAIN)).toBe(false);
  });

  for (const origin of ORIGINS) {
    it.each(NOT_SHOWN)(`unusedConfigUrlNotice (${origin}) shows the placeholder for %s`, (_name, value) => {
      const notice = unusedConfigUrlNotice("./.kagura.json", value, origin, "https://memory.kagura-ai.com/mcp")!;
      expect(notice).toContain(`(${NOT_A_PLAIN_URL}) was not used`);
      expect(notice).toContain(REMEDY[origin]);
      expect(notice).not.toContain(value.trim());
      expect(plainLine(notice)).toBe(true);
    });

    it(`unusedConfigUrlNotice (${origin}) cuts a long URL and quotes it in no remedy`, () => {
      const notice = unusedConfigUrlNotice("./.kagura.json", LONG, origin, "https://memory.kagura-ai.com/mcp")!;
      expect(notice).toContain(`(${LONG.slice(0, SHOWN_URL_MAX)}\u2026) was not used`);
      expect(notice).not.toContain(LONG);
      expect(notice).toContain(REMEDY[origin]);
    });
  }

  it("unusedConfigUrlNotice still compares the value as read", () => {
    // Same URL as the one used: no notice, whatever it would show as.
    expect(unusedConfigUrlNotice("./.kagura.json", `${LONG}/`, "env", LONG)).toBeNull();
    const odd = "https://cloned.example.test/\u202emcp";
    expect(unusedConfigUrlNotice("./.kagura.json", odd, "env", odd)).toBeNull();
  });

  it("harnessUnusedUrlNotice shows a plain URL once, and not in its remedy", () => {
    const notice = harnessUnusedUrlNotice("./.kagura.json", PLAIN, "KAGURA_API_KEY", "https://memory.kagura-ai.com/mcp")!;
    expect(notice).toContain(`(${PLAIN}) is not the entry's URL`);
    expect(notice.split(PLAIN)).toHaveLength(2);
    expect(notice).toContain(
      "To use that server, pass --mcp-url with that server's URL, or set KAGURA_MCP_URL to that server's URL.",
    );
    expect(afterFlagOrAssignment(notice, PLAIN)).toBe(false);
  });

  it.each([...NOT_SHOWN, ["an over-long URL", LONG]])(
    "harnessUnusedUrlNotice quotes %s in no remedy",
    (_name, value) => {
      const notice = harnessUnusedUrlNotice("./.kagura.json", value, null, "https://memory.kagura-ai.com/mcp")!;
      expect(notice).not.toContain(value.trim());
      expect(notice).toContain("pass --mcp-url with that server's URL, or set KAGURA_MCP_URL to that server's URL.");
      expect(plainLine(notice)).toBe(true);
    },
  );
});
