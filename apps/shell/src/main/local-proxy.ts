import { randomBytes, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { IncomingHttpHeaders, IncomingMessage, ServerResponse } from "node:http";
import { connect as connectNet } from "node:net";
import type { Duplex } from "node:stream";
import { extname, normalize, resolve, sep } from "node:path";

const CREDENTIAL_HEADER = "x-nyte-shell-token";

const MIME_TYPES = new Map<string, string>([
  [".html", "text/html; charset=utf-8"],
  [".js", "text/javascript; charset=utf-8"],
  [".mjs", "text/javascript; charset=utf-8"],
  [".css", "text/css; charset=utf-8"],
  [".json", "application/json; charset=utf-8"],
  [".svg", "image/svg+xml"],
  [".png", "image/png"],
  [".woff2", "font/woff2"],
  [".woff", "font/woff"],
  [".wasm", "application/wasm"],
]);

export interface LocalProxyOptions {
  readonly socketPath: string;
  readonly rendererDist?: string;
}

export interface LocalProxyHandle {
  readonly origin: string;
  readonly token: string;
  close(): Promise<void>;
}

function sameToken(candidate: string, expected: Buffer): boolean {
  const given = Buffer.from(candidate, "utf8");

  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Adds the credential to proxy requests and clears it when a redirect leaves the proxy. */
export function installProxyCredential(
  webRequest: Pick<Electron.WebRequest, "onBeforeSendHeaders">,
  proxy: Pick<LocalProxyHandle, "origin" | "token">,
): void {
  const socketOrigin = proxy.origin.replace(/^http:/u, "ws:");

  webRequest.onBeforeSendHeaders(({ url, initiatorOrigin, requestHeaders }, callback) => {
    const target = URL.parse(url);

    for (const name of Object.keys(requestHeaders)) {
      if (name.toLowerCase() === CREDENTIAL_HEADER) delete requestHeaders[name];
    }

    if (
      target !== null &&
      ((target.protocol === "http:" && target.origin === proxy.origin) ||
        (target.protocol === "ws:" && target.origin === socketOrigin)) &&
      (initiatorOrigin === undefined || initiatorOrigin === proxy.origin)
    ) {
      requestHeaders[CREDENTIAL_HEADER] = proxy.token;
    }

    callback({ requestHeaders });
  });
}

function strippedHeaders(headers: IncomingHttpHeaders): Record<string, string | string[]> {
  const out: Record<string, string | string[]> = {};

  for (const [key, value] of Object.entries(headers)) {
    const lower = key.toLowerCase();

    if (
      lower === "origin" ||
      lower === "cookie" ||
      lower === CREDENTIAL_HEADER ||
      value === undefined
    ) {
      continue;
    }
    out[key] = value;
  }

  return out;
}

function serveStaticFile(distDir: string, pathname: string, res: ServerResponse): boolean {
  const clean = normalize(pathname).replace(/^(\.\.(\/|\\|$))+/u, "");
  const candidate = resolve(distDir, clean === "/" ? "index.html" : `.${clean}`);
  const rootPrefix = distDir.endsWith(sep) ? distDir : `${distDir}${sep}`;

  if (candidate !== distDir && !candidate.startsWith(rootPrefix)) return false;

  const target =
    existsSync(candidate) && statSync(candidate).isFile()
      ? candidate
      : extname(clean) === ""
        ? resolve(distDir, "index.html")
        : undefined;

  if (target === undefined || !existsSync(target) || !statSync(target).isFile()) return false;

  const assetsPrefix = `${resolve(distDir, "assets")}${sep}`;
  const isImmutableAsset = target.startsWith(assetsPrefix) && !target.endsWith(`${sep}index.html`);
  const type = MIME_TYPES.get(extname(target)) ?? "application/octet-stream";

  res.statusCode = 200;
  res.setHeader("Content-Type", type);
  res.setHeader(
    "Cache-Control",
    isImmutableAsset ? "public, max-age=31536000, immutable" : "no-cache",
  );
  createReadStream(target).pipe(res);

  return true;
}

function writeRawHeaders(req: IncomingMessage): string {
  const lines = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/1.1`];

  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i];
    const value = req.rawHeaders[i + 1];

    if (name === undefined || value === undefined) continue;
    const lower = name.toLowerCase();

    if (lower === "origin" || lower === "cookie" || lower === CREDENTIAL_HEADER) continue;
    lines.push(`${name}: ${value}`);
  }

  lines.push("", "");

  return lines.join("\r\n");
}

function rejectSocket(socket: Duplex): void {
  socket.end("HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n");
}

/**
 * Starts a fail-closed loopback HTTP + WebSocket bridge to the Go server's Unix socket so
 * Chromium windows talk to `/api/control` over one native WebSocket with zero data on Electron IPC.
 */
export async function startLocalProxy(options: LocalProxyOptions): Promise<LocalProxyHandle> {
  const token = randomBytes(32).toString("hex");
  const tokenBuf = Buffer.from(token, "utf8");
  const distDir =
    options.rendererDist !== undefined && existsSync(options.rendererDist)
      ? resolve(options.rendererDist)
      : undefined;

  let expectedHost = "";
  let expectedOrigin = "";

  const authorized = (req: IncomingMessage): boolean => {
    if (req.headers.host !== expectedHost) return false;
    const origin = req.headers.origin;

    if (origin !== undefined && origin !== expectedOrigin) return false;

    const credential = req.headers[CREDENTIAL_HEADER];

    return typeof credential === "string" && sameToken(credential, tokenBuf);
  };

  const server = createServer((req, res) => {
    if (!authorized(req)) {
      res.statusCode = 403;
      res.end("Forbidden");

      return;
    }

    const parsed = new URL(req.url ?? "/", expectedOrigin);
    const isApi = parsed.pathname === "/api" || parsed.pathname.startsWith("/api/");

    if (!isApi && distDir !== undefined && (req.method === "GET" || req.method === "HEAD")) {
      if (serveStaticFile(distDir, parsed.pathname, res)) return;
      res.statusCode = 404;
      res.end("Not Found");

      return;
    }

    const upstream = httpRequest(
      {
        socketPath: options.socketPath,
        method: req.method,
        path: req.url ?? "/",
        headers: strippedHeaders(req.headers),
      },
      (upRes) => {
        res.writeHead(upRes.statusCode ?? 502, upRes.headers);
        upRes.pipe(res);
      },
    );

    upstream.on("error", () => {
      if (!res.headersSent) {
        res.statusCode = 502;
        res.end("Nyte server unavailable");
      } else {
        res.end();
      }
    });

    req.pipe(upstream);
  });

  server.on("upgrade", (req, socket, head) => {
    if (req.headers.origin !== expectedOrigin || !authorized(req)) {
      rejectSocket(socket);

      return;
    }

    const upstream = connectNet(options.socketPath);

    const teardown = (): void => {
      socket.destroy();
      upstream.destroy();
    };

    upstream.on("error", teardown);
    socket.on("error", teardown);
    upstream.on("connect", () => {
      upstream.write(writeRawHeaders(req));
      if (head.length > 0) upstream.write(head);
      upstream.pipe(socket);
      socket.pipe(upstream);
    });
  });

  await new Promise<void>((resolveReady, rejectReady) => {
    server.once("error", rejectReady);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", rejectReady);
      resolveReady();
    });
  });

  const address = server.address();

  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("Local proxy failed to bind to an ephemeral loopback port.");
  }

  expectedHost = `127.0.0.1:${address.port}`;
  expectedOrigin = `http://${expectedHost}`;

  return {
    origin: expectedOrigin,
    token,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
