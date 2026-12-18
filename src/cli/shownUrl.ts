/**
 * How a URL the user may not have written (a `.kagura.json` `mcp_url`, or
 * a server base taken from one) is rendered in a notice, a warning, an
 * error or a doctor check.
 *
 * Such a value is shown only when it reads as a plain http(s) URL: it
 * parses with an `http:` or `https:` scheme and a host, names no user or
 * password (`user:pass@host`), and holds none of these once its ends are
 * trimmed:
 *
 * - a control character (C0, DEL, C1), a format character (the
 *   bidirectional marks and overrides U+061C, U+200E/U+200F,
 *   U+202A-U+202E, U+2066-U+2069, zero-width characters) or whitespace;
 * - a character a shell reads as syntax ({@link SHELL_SYNTAX}): a
 *   backtick, `$`, `;`, `&`, `|`, `<`, `>`, a single or double quote, a
 *   backslash, `(`, `)`, `{`, `}`, `[`, `]`, `*` or `!`. (`~` and `#` are
 *   kept.)
 *
 * Anything else is shown as {@link NOT_A_PLAIN_URL}, so the text around it
 * reads as written. A long URL is cut at {@link SHOWN_URL_MAX} characters
 * with an ellipsis.
 *
 * A value read from a `.kagura.json` is shown in the descriptive part of a
 * message only, never inside a command the user is told to run or after a
 * flag or variable assignment: a remedy names the flag or variable and
 * says "that server's URL" instead.
 *
 * Only what is shown changes: comparisons and requests keep the raw
 * value.
 */

/** What is shown in place of a value that is not a plain http(s) URL. */
export const NOT_A_PLAIN_URL = "(a value that is not a plain http(s) URL)";

/** The most characters of a URL shown before the ellipsis. */
export const SHOWN_URL_MAX = 200;

/** Control, format, line/paragraph separator, unpaired surrogate or whitespace. */
const NOT_PLAIN = /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}\p{Zs}\s]/u;

/** Characters a shell reads as syntax: a URL holding one is not shown. */
const SHELL_SYNTAX = /[`$;&|<>'"\\(){}[\]*!]/;

/** A user or password before the host: `scheme://…@`. */
const USERINFO = /^[a-z][a-z0-9+.-]*:\/*[^/?#]*@/i;

/** True when `text` holds no character {@link NOT_PLAIN} matches. */
export function isPlainText(text: string): boolean {
  return !NOT_PLAIN.test(text);
}

/** True when `text` holds a character {@link SHELL_SYNTAX} matches. */
export function hasShellSyntax(text: string): boolean {
  return SHELL_SYNTAX.test(text);
}

/** Render `value` for a message by the rules above. */
export function showUrl(value: string): string {
  const url = value.trim();
  if (url === "" || !isPlainText(url) || SHELL_SYNTAX.test(url) || USERINFO.test(url)) return NOT_A_PLAIN_URL;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return NOT_A_PLAIN_URL;
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname === "" ||
    parsed.username !== "" ||
    parsed.password !== ""
  ) {
    return NOT_A_PLAIN_URL;
  }
  // By code point, so a character outside the BMP is never split.
  const points = Array.from(url);
  if (points.length > SHOWN_URL_MAX) return `${points.slice(0, SHOWN_URL_MAX).join("")}…`;
  return url;
}

/**
 * `value` as read when {@link showUrl} would show it (whole or cut), else
 * {@link NOT_A_PLAIN_URL}: for a report's data, where a long URL is kept
 * whole.
 */
export function reportedUrl(value: string): string {
  return showUrl(value) === NOT_A_PLAIN_URL ? NOT_A_PLAIN_URL : value;
}
