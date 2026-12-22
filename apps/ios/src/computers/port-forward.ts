import { openByteStream } from "@nyte-ai/sdk/server/bytes";
import type { ByteStream, BytesSocket } from "@nyte-ai/sdk/server/bytes";

export interface ForwardLink {
  ticket(port: number): Promise<string>;
  dataSocket(): BytesSocket;
}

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

export function loopbackPort(url: string): number {
  const [, scheme = "", , , port = ""] = AUTHORITY.exec(url) ?? [];

  if (port !== "") return Number(port);

  return scheme.toLowerCase() === "https://" ? 443 : 80;
}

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
