import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { createServer, request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage, Server } from "node:http";
import { connect as connectNet } from "node:net";
import { pipeline } from "node:stream";
import type { Duplex } from "node:stream";
import { connect as connectTls } from "node:tls";
import { startingPage } from "../shared/splash.ts";
import { sendUi } from "./ui-files.ts";
import type { UiFolder } from "./ui-files.ts";
import { writeAtomically } from "./write-atomically.ts";

export const CREDENTIAL_HEADER = "x-nyte-shell-token";

const STARTING_PAGE = startingPage();

const PAGE_WAIT_MS = 1000;

const SERVER_WAIT_MS = 3000;

const SERVER_POLL_MS = 10;

/** Where the server is: a socket on this machine, or another host's address, read for each request. */
export type ServerPlace = { readonly socketPath: string } | { readonly address: () => string };

export type LocalProxyOptions = ServerPlace & LocalProxySettings;

export type Renderer =
  | UiFolder
  | { readonly kind: "server"; readonly port: number; readonly host?: "127.0.0.1" | "::1" };

export interface Renderers {
  readonly bundled: Renderer;
  readonly custom?: Renderer;
}

export interface LocalProxySettings {
  readonly renderers: Renderers;
  /**
   * Where the proxy keeps its port. The page's origin is the proxy's, and Chromium keys
   * localStorage by origin, so the drafts and settings a window keeps there come back only
   * when the next launch listens on the same port.
   */
  readonly portFile?: string;
  readonly pageWaitMs?: number;
  readonly serverWaitMs?: number;
  readonly pickPort?: () => number;
}

export interface LocalProxyHandle {
  readonly origin: string;
  readonly token: string;
  readonly customToken: string;
  close(): Promise<void>;
}

function sameToken(candidate: string, expected: Buffer): boolean {
  const given = Buffer.from(candidate, "utf8");

  return given.length === expected.length && timingSafeEqual(given, expected);
}

export function installProxyCredential(
  webRequest: Pick<Electron.WebRequest, "onBeforeSendHeaders">,
  proxies: () => readonly Pick<LocalProxyHandle, "origin" | "token">[],
): void {
  webRequest.onBeforeSendHeaders(({ url, initiatorOrigin, requestHeaders }, callback) => {
    const target = URL.parse(url);
    const origin =
      target?.protocol === "http:" || target?.protocol === "ws:"
        ? target.origin.replace(/^ws:/u, "http:")
        : undefined;
    const proxy = proxies().find((candidate) => candidate.origin === origin);

    for (const name of Object.keys(requestHeaders)) {
      if (name.toLowerCase() === CREDENTIAL_HEADER) delete requestHeaders[name];
    }

    if (
      proxy !== undefined &&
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

function writeRawHeaders(req: IncomingMessage, host: string | undefined): string {
  const lines = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/1.1`];

  for (let i = 0; i < req.rawHeaders.length; i += 2) {
    const name = req.rawHeaders[i];
    const value = req.rawHeaders[i + 1];

    if (name === undefined || value === undefined) continue;
    const lower = name.toLowerCase();

    if (lower === "origin" || lower === "cookie" || lower === CREDENTIAL_HEADER) continue;
    if (lower === "host" && host !== undefined) continue;
    lines.push(`${name}: ${value}`);
  }

  if (host !== undefined) lines.push(`Host: ${host}`);
  lines.push("", "");

  return lines.join("\r\n");
}

function dialServer(place: ServerPlace): {
  readonly socket: Duplex;
  readonly ready: "connect" | "secureConnect";
  readonly host: string | undefined;
} {
  if ("socketPath" in place) {
    return { socket: connectNet(place.socketPath), ready: "connect", host: undefined };
  }
  const { protocol, hostname, port, host } = new URL(place.address());

  return protocol === "https:"
    ? {
        socket: connectTls({
          host: hostname,
          port: port === "" ? 443 : Number(port),
          servername: hostname,
          ALPNProtocols: ["http/1.1"],
        }),
        ready: "secureConnect",
        host,
      }
    : {
        socket: connectNet(port === "" ? 80 : Number(port), hostname),
        ready: "connect",
        host,
      };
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

/** Serves both frontend sessions on one host origin, with the same server behind /api. */
export async function startLocalProxy(options: LocalProxyOptions): Promise<LocalProxyHandle> {
  const token = randomBytes(32).toString("hex");
  const tokenBuf = Buffer.from(token, "utf8");
  const customToken = randomBytes(32).toString("hex");
  const customBuf = Buffer.from(customToken, "utf8");

  let expectedHost = "";
  let expectedOrigin = "";

  const authorized = (req: IncomingMessage): Renderer | undefined => {
    if (req.headers.host !== expectedHost) return undefined;
    const origin = req.headers.origin;

    if (origin !== undefined && origin !== expectedOrigin) return undefined;

    const credential = req.headers[CREDENTIAL_HEADER];

    if (typeof credential !== "string") return undefined;
    if (sameToken(credential, tokenBuf)) return options.renderers.bundled;

    return sameToken(credential, customBuf) ? options.renderers.custom : undefined;
  };

  const server = createServer((req, res) => {
    const renderer = authorized(req);

    if (renderer === undefined) {
      res.statusCode = 403;
      res.end("Forbidden");

      return;
    }

    const { pathname } = new URL(req.url ?? "/", expectedOrigin);
    const api = apiPath(pathname);

    if (!api && renderer.kind !== "server") {
      void sendUi(renderer, pathname, res);

      return;
    }

    const page = req.headers["sec-fetch-dest"] === "document";
    const sent = {
      method: req.method,
      path: req.url ?? "/",
      headers: strippedHeaders(req.headers),
    };
    const answer = (upRes: IncomingMessage): void => {
      clearTimeout(pageWait);
      res.writeHead(upRes.statusCode ?? 502, upRes.headers);
      pipeline(upRes, res, () => undefined);
    };
    const upstream = ((): ClientRequest => {
      if (!api && renderer.kind === "server") {
        return httpRequest(
          { ...sent, host: renderer.host ?? "127.0.0.1", port: renderer.port },
          answer,
        );
      }
      if ("socketPath" in options) {
        return httpRequest({ ...sent, socketPath: options.socketPath }, answer);
      }
      const { protocol, hostname, port, host } = new URL(options.address());
      const request = protocol === "https:" ? httpsRequest : httpRequest;

      return request(
        {
          ...sent,
          hostname,
          ...(port === "" ? {} : { port }),
          headers: { ...sent.headers, host },
        },
        answer,
      );
    })();
    const pageWait = page
      ? setTimeout(() => {
          upstream.destroy(new Error("The server didn't answer for the page in time."));
        }, options.pageWaitMs ?? PAGE_WAIT_MS)
      : undefined;

    res.on("close", () => {
      clearTimeout(pageWait);
      if (!res.writableFinished) upstream.destroy();
    });

    upstream.on("error", () => {
      clearTimeout(pageWait);
      if (res.destroyed || res.headersSent) return;
      if (page) {
        res.writeHead(503, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
        });
        if (!api && renderer === options.renderers.custom) {
          res.end(
            "<!doctype html><meta charset=utf-8><title>Frontend unavailable</title><p>Start the frontend development server and reload, or choose Help › Frontend › Restore Default Frontend.</p>",
          );
        } else res.end(STARTING_PAGE);
      } else {
        res.statusCode = 502;
        res.end("Nyte server unavailable");
      }
    });

    req.pipe(upstream);
  });

  server.on("upgrade", (req, socket, head) => {
    const renderer = authorized(req);

    if (req.headers.origin !== expectedOrigin || renderer === undefined) {
      rejectSocket(socket);

      return;
    }

    const api = apiPath(new URL(req.url ?? "/", expectedOrigin).pathname);

    if (!api && renderer.kind !== "server") {
      rejectSocket(socket);

      return;
    }

    const deadline = Date.now() + (options.serverWaitMs ?? SERVER_WAIT_MS);

    const dial = (): void => {
      if (socket.destroyed) return;
      const {
        socket: upstream,
        ready,
        host,
      } = api || renderer.kind !== "server"
        ? dialServer(options)
        : {
            socket: connectNet(renderer.port, renderer.host ?? "127.0.0.1"),
            ready: "connect" as const,
            host: undefined,
          };
      const hangUp = (): void => void upstream.destroy();
      const again = (): void => {
        socket.off("close", hangUp);
        if (Date.now() < deadline) setTimeout(dial, SERVER_POLL_MS);
        else socket.destroy();
      };

      socket.once("close", hangUp);
      upstream.once("error", again);
      upstream.once(ready, () => {
        upstream.off("error", again);
        upstream.on("error", () => socket.destroy());
        upstream.write(writeRawHeaders(req, host));
        if (head.length > 0) upstream.write(head);
        upstream.pipe(socket);
        socket.pipe(upstream);
      });
    };

    socket.on("error", () => socket.destroy());
    dial();
  });

  const kept = options.portFile === undefined ? undefined : readKeptPort(options.portFile);
  const pick = options.pickPort ?? freshPort;
  const tries = [...(kept === undefined ? [] : [kept]), pick(), pick(), pick()];
  let chosen = 0;

  for (const port of [...tries, 0]) {
    if (await listen(server, port)) {
      chosen = port;
      break;
    }
  }

  const address = server.address();

  if (address === null || typeof address === "string") {
    server.close();
    throw new Error("Local proxy failed to bind to an ephemeral loopback port.");
  }

  expectedHost = `127.0.0.1:${address.port}`;
  expectedOrigin = `http://${expectedHost}`;

  if (options.portFile !== undefined && chosen !== 0 && chosen !== kept) {
    await writeAtomically(options.portFile, `${String(address.port)}\n`).catch((cause: unknown) =>
      console.error("Couldn't keep the window origin's port", cause),
    );
  }

  return {
    origin: expectedOrigin,
    token,
    customToken,
    close: () =>
      new Promise<void>((resolveClose) => {
        server.close(() => resolveClose());
      }),
  };
}
