import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { app, net, protocol, session } from "electron";
import {
  rendererContentSecurityPolicy,
  resolveRendererFile,
  shellContentSecurityPolicy,
} from "../shared/renderer-policy.ts";
import { MEDIA_PATH } from "@nyte-ai/schema";
import type { ByteRange, ByteReader } from "@nyte-ai/schema";
import { CANVAS_HOST, MEDIA_HOST, RENDERER_HOST } from "../shared/renderer-scheme.ts";
import type { rendererScheme } from "../shared/renderer-scheme.ts";

export function canvasShellUrl(scheme: ReturnType<typeof rendererScheme>): string {
  return `${scheme}://${CANVAS_HOST}/index.html`;
}

export function mediaOrigin(scheme: ReturnType<typeof rendererScheme>): string {
  return `${scheme}://${MEDIA_HOST}`;
}

export function registerRenderer(input: {
  readonly scheme: ReturnType<typeof rendererScheme>;
  readonly shellRoot: string;
  readonly host: () => ((path: string, range: ByteRange) => Promise<ByteReader>) | undefined;
}): string {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: input.scheme,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        stream: true,
        codeCache: true,
      },
    },
  ]);

  const developmentUrl = process.env.ELECTRON_RENDERER_URL;

  const developmentOrigin =
    developmentUrl === undefined ? undefined : new URL(developmentUrl).origin;

  const rendererOrigin = developmentOrigin ?? `${input.scheme}://${RENDERER_HOST}`;

  const policies = {
    [RENDERER_HOST]: rendererContentSecurityPolicy({
      developmentOrigin,
      canvasOrigin: `${input.scheme}://${CANVAS_HOST}`,
      mediaOrigin: mediaOrigin(input.scheme),
    }),
    [CANVAS_HOST]: shellContentSecurityPolicy({ frameAncestor: rendererOrigin }),
  };

  void app.whenReady().then(() => {
    if (developmentOrigin !== undefined) {
      session.defaultSession.webRequest.onHeadersReceived(
        { urls: [`${developmentOrigin}/*`] },
        (details, callback) => {
          callback({
            responseHeaders:
              details.resourceType === "mainFrame"
                ? {
                    ...details.responseHeaders,
                    "Content-Security-Policy": [policies[RENDERER_HOST]],
                  }
                : details.responseHeaders,
          });
        },
      );
    }

    const roots = {
      [RENDERER_HOST]:
        developmentOrigin === undefined ? join(import.meta.dirname, "../renderer") : undefined,
      [CANVAS_HOST]: input.shellRoot,
    };

    protocol.handle(input.scheme, async (request) => {
      if (request.method !== "GET") return new Response(null, { status: 405 });
      const url = new URL(request.url);

      if (url.host === MEDIA_HOST) return serveMedia(url, request, input.host());
      const target = resolveRendererFile(roots, request.url);

      if (target.kind === "refused") return new Response(null, { status: target.status });

      try {
        const response = await net.fetch(pathToFileURL(target.path).toString());

        if (!target.html && target.host === RENDERER_HOST) return response;
        const headers = new Headers(response.headers);

        if (target.host === CANVAS_HOST) headers.set("Access-Control-Allow-Origin", "*");

        if (target.html) headers.set("Content-Security-Policy", policies[target.host]);

        return new Response(response.body, { status: response.status, headers });
      } catch {
        return new Response(null, { status: 404 });
      }
    });
  });

  return developmentUrl ?? `${input.scheme}://${RENDERER_HOST}/`;
}

async function serveMedia(
  url: URL,
  request: Request,
  open: ((path: string, range: ByteRange) => Promise<ByteReader>) | undefined,
): Promise<Response> {
  if (!url.pathname.startsWith(`${MEDIA_PATH}/`) || open === undefined) {
    return new Response(null, { status: 404 });
  }
  let path: string;

  try {
    path = decodeURIComponent(url.pathname.slice(MEDIA_PATH.length + 1));
  } catch {
    return new Response(null, { status: 400 });
  }

  const asked = parseRange(request.headers.get("Range"));

  const wanted: ByteRange =
    asked === null
      ? { offset: 0 }
      : asked.kind === "suffix"
        ? { offset: 0, length: 0 }
        : asked.end === null
          ? { offset: asked.start }
          : { offset: asked.start, length: asked.end + 1 - asked.start };

  const first = await open(path, wanted).catch(() => null);

  if (first === null) return new Response(null, { status: 404 });
  const { size, mime } = first;

  if (size === null || mime === null || !mime.startsWith("video/")) {
    await first.close();

    return new Response(null, { status: 415 });
  }
  const range = asked === null ? null : satisfiable(asked, size);

  if (range?.kind === "unsatisfiable") {
    await first.close();

    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  const start = range?.start ?? 0;
  const end = range?.end ?? size - 1;

  const headers = {
    "Accept-Ranges": "bytes",
    "Cache-Control": "no-store",
    "Content-Type": mime,
    "Content-Length": String(end + 1 - start),
    "X-Content-Type-Options": "nosniff",
  };

  if (size === 0) {
    await first.close();

    return new Response(null, { status: 200, headers });
  }

  if (asked?.kind === "suffix") await first.close();
  const reader = asked?.kind === "suffix" ? await open(path, { offset: start }) : first;
  const body = mediaBody(reader, end + 1 - start, path);

  return range === null
    ? new Response(body, { status: 200, headers })
    : new Response(body, {
        status: 206,
        headers: { ...headers, "Content-Range": `bytes ${start}-${end}/${size}` },
      });
}

function parseRange(
  header: string | null,
):
  | { readonly kind: "from"; readonly start: number; readonly end: number | null }
  | { readonly kind: "suffix"; readonly length: number }
  | null {
  const match = header === null ? null : /^bytes=(\d*)-(\d*)$/u.exec(header.trim());

  if (match === null || (match[1] === "" && match[2] === "")) return null;

  if (match[1] === "") return { kind: "suffix", length: Number(match[2]) };
  const start = Number(match[1]);
  const end = match[2] === "" ? null : Number(match[2]);

  return end !== null && end < start ? null : { kind: "from", start, end };
}

function satisfiable(
  asked: NonNullable<ReturnType<typeof parseRange>>,
  size: number,
):
  | { readonly kind: "range"; readonly start: number; readonly end: number }
  | { readonly kind: "unsatisfiable" } {
  if (asked.kind === "suffix") {
    return asked.length === 0 || size === 0
      ? { kind: "unsatisfiable" }
      : { kind: "range", start: Math.max(0, size - asked.length), end: size - 1 };
  }

  return asked.start >= size
    ? { kind: "unsatisfiable" }
    : { kind: "range", start: asked.start, end: Math.min(asked.end ?? size - 1, size - 1) };
}

function mediaBody(reader: ByteReader, length: number, path: string): ReadableStream<Uint8Array> {
  const chunks = reader.chunks()[Symbol.asyncIterator]();
  let left = length;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      const next = await chunks.next();

      if (next.done === true) {
        if (left > 0) controller.error(new Error(`${path} ended before the range it promised.`));
        else controller.close();

        return;
      }
      const piece = next.value.subarray(0, left);
      left -= piece.byteLength;
      controller.enqueue(piece);

      if (left > 0) return;
      controller.close();
      await reader.close();
    },
    cancel: () => reader.close(),
  });
}
