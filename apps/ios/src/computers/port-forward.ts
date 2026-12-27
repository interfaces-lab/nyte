import { openByteStream } from "@nyte-ai/sdk/server/bytes";
import type { ByteStream, BytesSocket } from "@nyte-ai/sdk/server/bytes";

/** A TCP port on the computer. The server connects to `host`, or to its own localhost without one. */
export interface ForwardTarget {
  readonly port: number;
  readonly host?: string;
}

/** How forwards reach the computer: whether a port answers there, a ticket for one connection, and a socket to redeem it on. */
export interface ForwardLink {
  answers(target: ForwardTarget): Promise<boolean>;
  ticket(target: ForwardTarget): Promise<string>;
  dataSocket(): BytesSocket;
}

/** A listener on this phone's loopback. `stopped` says iOS closed it; `end` and `close` take effect after the writes before them. */
export interface LoopbackPort {
  listen(port: number): Promise<number>;
  read(id: number): Promise<Uint8Array | null>;
  write(id: number, bytes: Uint8Array): Promise<void>;
  end(id: number): void;
  close(id: number, abort: boolean): void;
  stop(): void;
  addListener(event: "connection", listener: (event: { readonly id: number }) => void): unknown;
  addListener(event: "stopped", listener: () => void): unknown;
}

/** A port on this phone that carries each connection to it to one port on the computer. */
export interface PortForward {
  readonly port: number;
  stop(): void;
}

const AUTHORITY = /^(https?:\/\/)([^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)(?::(\d*))?/iu;

const IPV4 = /^\d+(?:\.\d+){3}$/u;

/** Where a loopback link points on the computer: the address it names, so 127.0.0.1 never reaches what listens on ::1 alone. */
export function forwardTarget(url: string): ForwardTarget {
  const [, scheme = "", , name = "", digits = ""] = AUTHORITY.exec(url) ?? [];
  const port = digits === "" ? (scheme.toLowerCase() === "https://" ? 443 : 80) : Number(digits);

  if (name === "0.0.0.0") return { port, host: "127.0.0.1" };

  if (name.startsWith("[")) return { port, host: "::1" };

  return IPV4.test(name) ? { port, host: name } : { port };
}

/** The link as this phone opens it: the same page on the port that listens here. */
export function localUrl(url: string, port: number): string {
  return url.replace(
    AUTHORITY,
    (_whole, scheme: string, user: string | undefined, host: string) => {
      const lower = host.toLowerCase();
      const kept = lower === "localhost" || lower === "127.0.0.1" ? host : "localhost";

      return `${scheme}${user ?? ""}${kept}:${String(port)}`;
    },
  );
}

/** Listens on this phone, on the computer's port number when it is free here, and carries each connection to `target`. A listener iOS closes listens again on the same port; `lost` says it couldn't. */
export async function forwardPort(
  target: ForwardTarget,
  link: ForwardLink,
  listener: LoopbackPort,
  lost: () => void,
): Promise<PortForward> {
  let stopped = false;

  listener.addListener("connection", ({ id }) => void relay(id, target, link, listener));

  const port = await listener
    .listen(target.port)
    .catch(() => listener.listen(0))
    .catch((cause: unknown) => {
      listener.stop();
      throw cause;
    });

  listener.addListener("stopped", () => {
    if (stopped) return;

    listener.listen(port).catch(() => {
      listener.stop();
      lost();
    });
  });

  return {
    port,
    stop() {
      stopped = true;
      listener.stop();
    },
  };
}

const BROWSER_LEFT = "the browser's connection closed";

async function relay(id: number, target: ForwardTarget, link: ForwardLink, listener: LoopbackPort) {
  let stream: ByteStream | undefined;

  try {
    const ticket = await link.ticket(target);

    stream = await openByteStream(link.dataSocket(), ticket, {
      data(chunk) {
        const size = chunk.length;

        listener.write(id, chunk).then(
          () => stream?.taken(size),
          () => stream?.reset(BROWSER_LEFT),
        );
      },
      end: () => listener.end(id),
      closed: (error) => listener.close(id, error !== null),
    });

    for (let chunk = await listener.read(id); chunk !== null; chunk = await listener.read(id)) {
      await stream.write(chunk);
    }

    stream.end();
  } catch {
    stream?.reset(BROWSER_LEFT);
    listener.close(id, true);
  }
}
