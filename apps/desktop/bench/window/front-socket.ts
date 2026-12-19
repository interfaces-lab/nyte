import { mkdir, rm } from "node:fs/promises";
import { createServer, request } from "node:http";
import type { IncomingMessage, Server } from "node:http";
import { connect } from "node:net";
import type { Socket } from "node:net";
import { join } from "node:path";
import type { Duplex } from "node:stream";
import { sendRendererFile } from "./bench-app.ts";

/** A stand-in server socket from {@link frontSocket}. */
export interface FrontSocket {
  /** The home whose server socket this is, for the app's `NYTE_HOME`. */
  readonly home: string;
  /** Starts answering on the socket, as a server that has just come up does. */
  listen(): Promise<void>;
  /** Stops answering, drops open connections and deletes the home. */
  close(): Promise<void>;
}

function rawRequest(req: IncomingMessage): string {
  const lines = [`${req.method ?? "GET"} ${req.url ?? "/"} HTTP/1.1`];

  for (let index = 0; index < req.rawHeaders.length; index += 2) {
    lines.push(`${req.rawHeaders[index] ?? ""}: ${req.rawHeaders[index + 1] ?? ""}`);
  }

  return `${lines.join("\r\n")}\r\n\r\n`;
}

function delayed(from: Socket, to: Duplex, delayMs: number): void {
  from.on("data", (chunk: Buffer) => {
    if (delayMs === 0) to.write(chunk);
    else setTimeout(() => to.write(chunk), delayMs);
  });
  from.on("end", () => setTimeout(() => to.end(), delayMs));
  from.on("error", () => to.destroy());
}

/**
 * Makes a server socket in `home` that stands in front of the bench's real server at `server`.
 * Pages come from the renderer build at `renderer`, as the real server serves its embedded copy.
 * Requests to `/api` go on to the real server, and its answers are held back `delayMs`. Nothing
 * answers on the socket until `listen` is called.
 */
export async function frontSocket(
  home: string,
  server: string,
  renderer: string,
  delayMs: number,
): Promise<FrontSocket> {
  const path = join(home, "server", "nyte.sock");
  const http: Server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://nyte").pathname;

    if (pathname !== "/api" && !pathname.startsWith("/api/")) {
      sendRendererFile(renderer, pathname, res);

      return;
    }
    const upstream = request(
      { socketPath: server, method: req.method, path: req.url, headers: req.headers },
      (answer) => {
        setTimeout(() => {
          res.writeHead(answer.statusCode ?? 502, answer.headers);
          answer.pipe(res);
        }, delayMs);
      },
    );

    upstream.on("error", () => res.writeHead(502).end());
    req.pipe(upstream);
  });

  http.on("upgrade", (req, client: Duplex, head: Buffer) => {
    const upstream = connect(server, () => {
      upstream.write(rawRequest(req));
      if (head.length > 0) upstream.write(head);
      delayed(upstream, client, delayMs);
      client.pipe(upstream);
    });

    upstream.on("error", () => client.destroy());
    client.on("error", () => upstream.destroy());
  });

  await mkdir(join(home, "server"), { recursive: true });

  return {
    home,
    listen: () =>
      new Promise((listening, failed) => {
        http.once("error", failed);
        http.listen(path, () => listening());
      }),
    async close() {
      http.closeAllConnections();
      await new Promise((closed) => http.close(() => closed(undefined)));
      await rm(home, { recursive: true, force: true });
    },
  };
}
