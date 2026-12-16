/**
 * Where a link in the transcript leads. Pure, so the tests can run it without native modules.
 * Agent links name a chat, web links go to a browser, and anything without a scheme names a file
 * in the chat's folder.
 */
export type LinkTarget =
  | { readonly kind: "agent"; readonly session: string }
  | { readonly kind: "web"; readonly url: string }
  | { readonly kind: "loopback"; readonly url: string }
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "unsupported" };

/** Links that name a file: `file:` URLs and anything with no scheme that isn't a fragment. */
export const FILE_LINK = String.raw`^(file:|(?![a-zA-Z][a-zA-Z\d+.-]*:|#))`;

/**
 * Loopback web links, as a pattern native Markdown matches. It reads lowercase hosts only, since
 * it must also compile as an NSRegularExpression; `onLoopback` decides taps in any case.
 */
export const LOOPBACK_LINK = String.raw`^https?://([^/?#@]*@)?(localhost|[^/?#:@]+\.localhost|127(\.(25[0-5]|2[0-4][0-9]|1?[0-9]?[0-9])){3}|0\.0\.0\.0|\[::1?\])(:[0-9]+)?([/?#]|$)`;

const FILE_PATTERN = new RegExp(FILE_LINK, "u");

const WEB = /^https?:\/\//iu;

const AUTHORITY = /^https?:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)(:\d*)?/iu;

const IPV4_LOOPBACK = /^127(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/u;

const LINE_SUFFIX = /:\d+(?::\d+)?(?:-\d+(?::\d+)?)?$/u;

export function linkTarget(url: string): LinkTarget {
  if (url.startsWith("agent:")) return { kind: "agent", session: url.slice("agent:".length) };

  if (WEB.test(url)) return onLoopback(url) ? { kind: "loopback", url } : { kind: "web", url };

  if (FILE_PATTERN.test(url)) return { kind: "file", path: fileLinkPath(url) };

  return { kind: "unsupported" };
}

/** Whether `url` is an http(s) address on the machine that wrote it: localhost, `*.localhost`, 127.0.0.0/8, `[::1]` or 0.0.0.0. */
export function onLoopback(url: string): boolean {
  const host = AUTHORITY.exec(url)?.[1]?.toLowerCase().replace(/\.$/u, "");

  if (host === undefined || host === "") return false;

  return (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    IPV4_LOOPBACK.test(host) ||
    host === "0.0.0.0" ||
    host === "[::1]" ||
    host === "[::]" ||
    host === "[0:0:0:0:0:0:0:1]"
  );
}

/** The host and port of a web link, such as `localhost:5173`, for naming it in a message. */
export function webAddress(url: string): string {
  const match = AUTHORITY.exec(url);

  if (match === null) return url;

  return `${match[1] ?? ""}${match[2] ?? ""}`;
}

/** The path a file link names, decoded, without its `file://` prefix, fragment, or `:line` suffix. */
export function fileLinkPath(url: string): string {
  const bare = url.replace(/^file:(?:\/\/[^/]*)?/iu, "").replace(/[?#].*$/u, "");

  return safeDecode(bare).replace(LINE_SUFFIX, "");
}

/** The path a file link shows, as Copy Path puts it on the clipboard: decoded, line suffix kept. */
export function copiedFilePath(url: string): string {
  return safeDecode(url.replace(/^file:(?:\/\/[^/]*)?/iu, ""));
}

/** Where a linked file sits relative to the chat's folder. */
export type FolderPlace =
  | { readonly kind: "inside"; readonly path: string }
  | { readonly kind: "folder" }
  | { readonly kind: "outside" };

/**
 * Places `path` in the folder at `root`. A relative path is read from the folder; an absolute one
 * counts only when it is under `root`. `root` is undefined when the chat's folder isn't known,
 * which leaves only relative paths placeable.
 */
export function placeInFolder(path: string, root: string | undefined): FolderPlace {
  if (path.startsWith("~")) return { kind: "outside" };

  const absolute = path.startsWith("/");
  const relative = absolute ? relativeTo(path, root) : normalize(path);

  if (relative === undefined) return { kind: "outside" };

  if (relative === "" || path.endsWith("/")) return { kind: "folder" };

  return { kind: "inside", path: relative };
}

/** The last part of a path, such as `a.ts` for `src/a.ts`. */
export function fileName(path: string): string {
  return path.split("/").findLast(Boolean) ?? path;
}

function relativeTo(path: string, root: string | undefined): string | undefined {
  if (root === undefined) return undefined;
  const base = normalize(root);
  const full = normalize(path);

  if (base === undefined || full === undefined) return undefined;

  if (full === base) return "";

  return full.startsWith(`${base}/`) ? full.slice(base.length + 1) : undefined;
}

function normalize(path: string): string | undefined {
  const parts: string[] = [];

  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;

    if (part !== "..") {
      parts.push(part);
      continue;
    }

    if (parts.pop() === undefined) return undefined;
  }

  return parts.join("/");
}

/** A stretch of plain text, cut into its words and the web addresses in it. */
export type TextRun =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "link"; readonly url: string };

const URL_IN_TEXT = /https?:\/\/[^\s<>"'`]+/giu;

const TRAILING_PUNCTUATION = /[.,;:!?'"]+$/u;

/** Splits `text` into plain runs and http(s) links, leaving trailing punctuation out of each link. */
export function textRuns(text: string): TextRun[] {
  const runs: TextRun[] = [];
  let from = 0;

  for (const match of text.matchAll(URL_IN_TEXT)) {
    const url = trimUrl(match[0]);

    if (!/^https?:\/\/[^/?#]/iu.test(url)) continue;

    if (match.index > from) runs.push({ kind: "text", text: text.slice(from, match.index) });
    runs.push({ kind: "link", url });
    from = match.index + url.length;
  }

  if (from < text.length) runs.push({ kind: "text", text: text.slice(from) });

  return runs;
}

function trimUrl(raw: string): string {
  let url = raw.replace(TRAILING_PUNCTUATION, "");

  while (url.endsWith(")") && count(url, "(") < count(url, ")")) {
    url = url.slice(0, -1).replace(TRAILING_PUNCTUATION, "");
  }

  return url;
}

function count(text: string, character: string): number {
  return text.split(character).length - 1;
}

/**
 * A pattern for exactly the file link `url`. Native Markdown tries the longest pattern first, so it
 * carries `FILE_LINK` whole to stay longer than it and win.
 */
export function exactFileLink(url: string): string {
  return `(?=^${escapePattern(url)}$)${FILE_LINK}`;
}

function escapePattern(text: string): string {
  return text.replaceAll(/[\\^$.*+?()[\]{}|]/gu, String.raw`\$&`);
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}
