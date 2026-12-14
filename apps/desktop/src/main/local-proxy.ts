import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import type { IncomingHttpHeaders, IncomingMessage, Server, ServerResponse } from "node:http";
import { connect as connectNet } from "node:net";
import type { Duplex } from "node:stream";
import { extname, normalize, resolve, sep } from "node:path";
import { writeAtomically } from "./write-atomically.ts";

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
  readonly rendererPort?: number;
  /**
   * Where the proxy keeps its port. The page's origin is the proxy's, and Chromium keys
   * localStorage by origin, so the drafts and settings a window keeps there come back only
   * when the next launch listens on the same port.
   */
  readonly portFile?: string;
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

function apiPath(pathname: string): boolean {
  return pathname === "/api" || pathname.startsWith("/api/");
}

function readKeptPort(path: string): number | undefined {
  try {
    const port = Number(readFileSync(path, "utf8").trim());

    return Number.isInteger(port) && port > 0 && port < 65_536 ? port : undefined;
  } catch {
    return undefined;
  }
}

// WARNING: Stay below macOS's ephemeral range; an outgoing connection there would take the kept port.
function freshPort(): number {
  return randomInt(20_000, 40_000);
}

function listen(server: Server, port: number): Promise<boolean> {
  return new Promise<boolean>((resolveListening, rejectListening) => {
    const failed = (error: NodeJS.ErrnoException): void => {
      if (port !== 0 && error.code === "EADDRINUSE") resolveListening(false);
      else rejectListening(error);
    };

    server.once("error", failed);
    server.listen(port, "127.0.0.1", () => {
      server.off("error", failed);
      resolveListening(true);
    });
  });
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
    const isApi = apiPath(parsed.pathname);

    if (!isApi && distDir !== undefined && (req.method === "GET" || req.method === "HEAD")) {
      if (serveStaticFile(distDir, parsed.pathname, res)) return;
      res.statusCode = 404;
      res.end("Not Found");

      return;
    }

    const upstream = httpRequest(
      {
        ...(isApi || options.rendererPort === undefined
          ? { socketPath: options.socketPath }
          : { host: "127.0.0.1", port: options.rendererPort }),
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

    const upstream =
      apiPath(new URL(req.url ?? "/", expectedOrigin).pathname) ||
      options.rendererPort === undefined
        ? connectNet(options.socketPath)
        : connectNet(options.rendererPort, "127.0.0.1");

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

  const kept = options.portFile === undefined ? undefined : readKeptPort(options.portFile);
  const tries = kept === undefined ? [freshPort(), freshPort(), freshPort()] : [kept];

  for (const port of [...tries, 0]) {
    if (await listen(server, port)) break;
  }

  const address = server.address();

  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("Local proxy failed to bind to an ephemeral loopback port.");
  }

  expectedHost = `127.0.0.1:${address.port}`;
  expectedOrigin = `http://${expectedHost}`;

  if (options.portFile !== undefined && address.port !== kept) {
    await writeAtomically(options.portFile, `${String(address.port)}\n`).catch((cause: unknown) =>
      console.error("Couldn't keep the window origin's port", cause),
    );
  }

  return {
    origin: expectedOrigin,
    token,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
