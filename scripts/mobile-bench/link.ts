import net from "node:net";
import { performance } from "node:perf_hooks";
import { sleep } from "./phone.ts";

export interface Link {
  readonly path: string;
  readonly dials: () => number;
  readonly downBytes: () => number;
  freeze(ms: number): void;
  close(): void;
}

export interface LinkShape {
  readonly roundTripMs: number;
  readonly downKbps: number;
}

export async function openLink(path: string, target: string, shape: LinkShape): Promise<Link> {
  const oneWayMs = shape.roundTripMs / 2;
  const sockets = new Set<net.Socket>();
  let frozenUntil = 0;
  let dials = 0;
  let downBytes = 0;

  const pipe = (from: net.Socket, to: net.Socket, kbps: number): void => {
    let idleAt = 0;
    let sent = Promise.resolve();
    sockets.add(from);
    from.on("data", (chunk) => {
      idleAt = Math.max(idleAt, performance.now()) + (chunk.length * 8) / kbps;
      const due = idleAt + oneWayMs;
      sent = sent.then(async () => {
        for (;;) {
          const wait = Math.max(due, frozenUntil + oneWayMs) - performance.now();
          if (wait <= 0) break;
          await sleep(wait);
        }
        if (kbps !== Infinity) downBytes += chunk.length;
        if (!to.destroyed) to.write(chunk);
      });
    });
    from.on("close", () => {
      sockets.delete(from);
      void sent.then(() => to.destroy());
    });
    from.on("error", () => undefined);
  };

  const listener = net.createServer((phone) => {
    dials += 1;
    const server = net.createConnection(target);
    pipe(phone, server, Infinity);
    pipe(server, phone, shape.downKbps);
  });
  await new Promise<void>((resolve) => listener.listen(path, resolve));

  return {
    path,
    dials: () => dials,
    downBytes: () => downBytes,
    freeze(ms) {
      frozenUntil = performance.now() + ms;
    },
    close() {
      listener.close();
      for (const socket of sockets) socket.destroy();
    },
  };
}
