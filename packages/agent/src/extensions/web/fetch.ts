import { readCapped } from "./body.ts";
import type { Fetch } from "./body.ts";
import { htmlToMarkdown, htmlToText } from "./html-markdown.ts";
import { DEFAULT_FETCH_SECONDS } from "./schema.ts";
import type { FetchInput, Format } from "./schema.ts";

const MAX_RESPONSE_BYTES = 5 * 1024 * 1024;

const MAX_REDIRECTS = 10;

/** The most characters of a page one result puts in the model's context, its cut marker included. */
export const CLIP_CHARS = 32_000;

const USER_AGENT =
  "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; Nyte/1.0; +https://nyte.sh";

const ACCEPT = {
  markdown:
    "text/markdown;q=1.0, text/x-markdown;q=0.9, text/plain;q=0.8, text/html;q=0.7, */*;q=0.1",
  text: "text/plain;q=1.0, text/markdown;q=0.9, text/html;q=0.8, */*;q=0.1",
  html: "text/html;q=1.0, application/xhtml+xml;q=0.9, text/plain;q=0.8, text/markdown;q=0.7, */*;q=0.1",
} satisfies Readonly<Record<Format, string>>;

/**
 * Fetches an http(s) URL, following up to ten redirects, and answers with its text: HTML as
 * markdown or plain text unless `html` is asked for, cut to `CLIP_CHARS` from the head. Refuses a
 * body over 5 MiB, an image (a tool result can't carry one to the model yet) and other binaries.
 */
export async function webFetch(
  fetch: Fetch,
  args: FetchInput,
  signal: AbortSignal,
): Promise<string> {
  const url = URL.parse(args.url);

  if (url === null || (url.protocol !== "http:" && url.protocol !== "https:")) {
    throw new Error(`Fetch an http:// or https:// URL; ${args.url} isn't one.`);
  }
  const format = args.format ?? "markdown";
  const seconds = args.timeout ?? DEFAULT_FETCH_SECONDS;
  const deadline = AbortSignal.timeout(seconds * 1000);

  try {
    const response = await follow(fetch, url, format, AbortSignal.any([signal, deadline]));

    const mime =
      (response.headers.get("content-type") ?? "").split(";", 1)[0]?.trim().toLowerCase() ?? "";

    if (mime.startsWith("image/") && mime !== "image/svg+xml") {
      await response.body?.cancel();
      throw new Error(`${url.href} is an image (${mime}); web_fetch can't show you images yet.`);
    }

    if (
      mime !== "" &&
      !mime.startsWith("text/") &&
      mime !== "application/json" &&
      !mime.endsWith("+json") &&
      mime !== "application/xml" &&
      !mime.endsWith("+xml") &&
      mime !== "application/javascript" &&
      mime !== "application/x-javascript"
    ) {
      await response.body?.cancel();
      throw new Error(`${url.href} is ${mime}; web_fetch reads text and HTML.`);
    }

    const body = new TextDecoder().decode(await readCapped(response, MAX_RESPONSE_BYTES));

    const text =
      mime !== "text/html" || format === "html"
        ? body
        : format === "markdown"
          ? htmlToMarkdown(body)
          : htmlToText(body);

    return text === "" ? "The page is empty." : clipHead(text);
  } catch (error) {
    if (deadline.aborted && !signal.aborted) {
      throw new Error(`${url.href} didn't answer within ${seconds} s.`, { cause: error });
    }

    throw error;
  }
}

async function follow(
  fetch: Fetch,
  start: URL,
  format: Format,
  signal: AbortSignal,
): Promise<Response> {
  let url = start;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    const response = await get(fetch, url, format, signal);
    const location = response.headers.get("location");

    if (response.status < 300 || response.status >= 400 || location === null) {
      if (response.ok) return response;
      await response.body?.cancel();
      throw new Error(
        `${url.href} answered HTTP ${response.status}${response.statusText === "" ? "" : ` ${response.statusText}`}.`,
      );
    }

    await response.body?.cancel();
    const next = new URL(location, url);

    if (next.protocol !== "http:" && next.protocol !== "https:") {
      throw new Error(`${url.href} redirects to ${next.href}, which isn't http(s).`);
    }
    url = next;
  }

  throw new Error(`${start.href} redirects more than ${MAX_REDIRECTS} times.`);
}

async function get(fetch: Fetch, url: URL, format: Format, signal: AbortSignal): Promise<Response> {
  const send = (agent: string) =>
    fetch(url, {
      headers: {
        "User-Agent": agent,
        Accept: ACCEPT[format],
        "Accept-Language": "en-US,en;q=0.9",
      },
      redirect: "manual",
      signal,
    });

  const response = await send(USER_AGENT);

  if (response.status !== 403 || response.headers.get("cf-mitigated") !== "challenge") {
    return response;
  }
  await response.body?.cancel();

  return send("nyte");
}

function clipHead(text: string): string {
  if (text.length <= CLIP_CHARS) return text;

  const marker = (count: number): string => `[… ${count.toLocaleString("en-US")} characters cut]`;
  const kept = Math.max(0, CLIP_CHARS - marker(text.length).length - 2);

  return `${text.slice(0, kept)}\n\n${marker(text.length - kept)}`;
}
