import { requireNativeModule } from "expo";
import type { NativeModule, SharedObject } from "expo";
import { makeTailnetHttp } from "./tailnet-http.ts";

/**
 * This iPhone's own device on the tailnet. `needsLogin` waits for a sign-in, and has `authURL`
 * once Tailscale has given it a sign-in page. `needsApproval` is signed in and waits for a tailnet
 * admin. `running` means the node has its own address and tailnet and can dial; until then it is
 * `starting`. `error` is a node that stopped, with why.
 */
export type TailnetStatus =
  | { readonly state: "stopped" }
  | { readonly state: "starting" }
  | { readonly state: "needsLogin"; readonly authURL?: string }
  | { readonly state: "needsApproval" }
  | {
      readonly state: "running";
      /** The device's MagicDNS name, such as `nyte-iphone.tail1234.ts.net`. */
      readonly name: string;
      readonly tailnet: string;
      /** The Tailscale account it is signed in as. */
      readonly login: string;
    }
  | { readonly state: "error"; readonly message: string };

/**
 * A WebSocket to a host on the tailnet, dialled through this iPhone's node. It opens when made. One
 * made with `inflates` inflates the binary messages a host deflated for it, which it asks for with
 * `deflate=1` in `url`, so `message` always has the message the host meant. It closes with 1002 on
 * one it can't inflate.
 */
export declare class TailnetSocket extends SharedObject<{
  open(): void;
  message(event: { readonly data: string | Uint8Array }): void;
  /**
   * The last event. A clean close carries the peer's close frame, or the one this side sent.
   * Otherwise `code` is 1006 and `reason` is the error that ended it, as
   * `"<NSError domain> <code>: <description>"` followed by the underlying error in parentheses when
   * there is one, such as `"NyteTailscale 1: the tailnet node isn't running"`.
   */
  close(event: { readonly code: number; readonly reason: string }): void;
}> {
  constructor(url: string, subprotocol: string | null, inflates: boolean);
  ready(): void;
  sendText(text: string): void;
  sendBytes(bytes: Uint8Array): void;
  close(code: number, reason: string): void;
}

/**
 * What a host answered a `TailnetTransfer`, whatever the status. `headers` names are lowercase.
 * `body` holds the answer in memory, except for a successful download, which is at `uri` instead.
 */
export interface TailnetAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
  readonly uri?: string;
}

/**
 * One HTTP request to a host on the tailnet, dialled through this iPhone's node, which is also
 * how the host knows the caller. It runs one of its methods once. Use `tailnetHttp`.
 */
export declare class TailnetTransfer extends SharedObject<{
  /** Bytes sent by an upload or received by a download. `total` is -1 when it isn't known. */
  progress(event: { readonly bytes: number; readonly total: number }): void;
}> {
  constructor();
  fetch(
    url: string,
    method: string,
    headers: Readonly<Record<string, string>>,
    body: Uint8Array | null,
  ): Promise<TailnetAnswer>;
  /** Sends the file at the `file://` URI `file` as the body. */
  upload(
    url: string,
    method: string,
    headers: Readonly<Record<string, string>>,
    file: string,
  ): Promise<TailnetAnswer>;
  /** A 2xx answer goes to `destination`, or to a new file in the caches when it is null. */
  download(
    url: string,
    headers: Readonly<Record<string, string>>,
    destination: string | null,
  ): Promise<TailnetAnswer>;
  cancel(): void;
}

declare class NyteTailscaleModule extends NativeModule<{
  onStatus(status: TailnetStatus): void;
}> {
  readonly TailnetSocket: typeof TailnetSocket;
  readonly TailnetTransfer: typeof TailnetTransfer;
  status(): TailnetStatus;
  start(controlURL: string): Promise<void>;
  stop(): Promise<void>;
  wake(): Promise<void>;
  signIn(controlURL: string): Promise<"signedIn" | "cancelled">;
  signOut(): Promise<void>;
  probe(url: string): Promise<number | null>;
}

export const nyteTailscale = requireNativeModule<NyteTailscaleModule>("NyteTailscale");

/** HTTP to a host on the tailnet through this iPhone's node: see `tailnet-http.ts`. */
export const tailnetHttp = makeTailnetHttp(() => new nyteTailscale.TailnetTransfer());
