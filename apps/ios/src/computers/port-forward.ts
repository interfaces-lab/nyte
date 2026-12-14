import { openByteStream } from "@nyte-ai/sdk/server/bytes";
import type { ByteStream, BytesSocket } from "@nyte-ai/sdk/server/bytes";

/** What forwarding needs of the host connection. */
export interface ForwardLink {
  /** A ticket for one stream to `port` on the host's machine. */
  ticket(port: number): Promise<string>;
  /** A new socket to the host's `/api/data`, opened with the bytes subprotocol. */
  dataSocket(): BytesSocket;
}

/** What forwarding needs of a port on this phone's loopback. `LoopbackListener` has it. */
export interface LoopbackPort {
  listen(port: number): Promise<number>;
  read(id: number): Promise<Uint8Array | null>;
  write(id: number, bytes: Uint8Array): Promise<void>;
  end(id: number): void;
  close(id: number, abort: boolean): void;
  stop(): void;
  addListener(event: "connection", listener: (event: { readonly id: number }) => void): unknown;
}

const AUTHORITY = /^(https?:\/\/)([^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)(?::(\d*))?/iu;

/** The host port a loopback link such as `http://localhost:5173/` names. */
export function loopbackPort(url: string): number {
  const [, scheme = "", , , port = ""] = AUTHORITY.exec(url) ?? [];

  if (port !== "") return Number(port);

  return scheme.toLowerCase() === "https://" ? 443 : 80;
}

/**
 * `url` at `port` on this phone. `localhost` and `127.0.0.1` stay as written, so a page that checks
 * its host or keeps cookies for it still works; any other loopback name becomes `localhost`.
 */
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

/**
 * Opens host port `port` on `listener`, at the same port when it is free here and on any free port
 * otherwise, and carries each connection the browser makes to the host, as a byte stream from
 * `ports.forward` on `/api/data`, until the listener stops.
 */
export async function forwardPort(
  port: number,
  link: ForwardLink,
  listener: LoopbackPort,
): Promise<number> {
  listener.addListener("connection", ({ id }) => void relay(id, port, link, listener));

  try {
    return await listener.listen(port).catch(() => listener.listen(0));
  } catch (cause) {
    listener.stop();
    throw cause;
  }
}

async function relay(id: number, port: number, link: ForwardLink, listener: LoopbackPort) {
  let stream: ByteStream | undefined;

  try {
    const ticket = await link.ticket(port);

    stream = await openByteStream(link.dataSocket(), ticket, {
      data(chunk) {
        const size = chunk.length;

        listener.write(id, chunk).then(
          () => stream?.taken(size),
          () => stream?.reset("the browser's connection closed"),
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
    stream?.reset("the browser's connection closed");
    listener.close(id, true);
  }
}
