/**
 * How a URL the user may not have written (a `.kagura.json` `mcp_url`, or
 * a server base taken from one) is rendered in a notice, a warning, an
 * error or a doctor check.
 *
 * Such a value is shown only when it reads as a plain http(s) URL: it
 * parses with an `http:` or `https:` scheme and a host, and holds no
 * control character (C0, DEL, C1), no format character (the bidirectional
 * marks and overrides U+061C, U+200E/U+200F, U+202A-U+202E,
 * U+2066-U+2069, zero-width characters) and no whitespace once its ends
 * are trimmed. Anything else is shown as {@link NOT_A_PLAIN_URL}, so the
 * text around it reads as written. A long URL is cut at
 * {@link SHOWN_URL_MAX} characters with an ellipsis.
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

/** True when `text` holds no character {@link NOT_PLAIN} matches. */
export function isPlainText(text: string): boolean {
  return !NOT_PLAIN.test(text);
}

/** A URL as {@link showUrl} renders it. */
export interface ShownUrl {
  /** The URL as given (trimmed), cut with an ellipsis when long, or {@link NOT_A_PLAIN_URL}. */
  text: string;
  /**
   * True when `text` is the whole URL, so a remedy may quote it for
   * copying; false when it was cut or replaced by the placeholder.
   */
  pasteable: boolean;
}

/** Render `value` for a message by the rules above. */
export function showUrl(value: string): ShownUrl {
  const url = value.trim();
  if (url === "" || !isPlainText(url))
    return { text: NOT_A_PLAIN_URL, pasteable: false };
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return { text: NOT_A_PLAIN_URL, pasteable: false };
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.hostname === ""
  ) {
    return { text: NOT_A_PLAIN_URL, pasteable: false };
  }
  // By code point, so a character outside the BMP is never split.
  const points = Array.from(url);
  if (points.length > SHOWN_URL_MAX)
    return {
      text: `${points.slice(0, SHOWN_URL_MAX).join("")}…`,
      pasteable: false,
    };
  return { text: url, pasteable: true };
}
