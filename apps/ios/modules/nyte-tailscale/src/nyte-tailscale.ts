import { requireNativeModule } from "expo";
import type { NativeModule, SharedObject } from "expo";

/**
 * This iPhone's own device on the tailnet. `needsLogin` waits for a sign-in, and has `authURL`
 * once Tailscale has given it a sign-in page. `needsApproval` is signed in and waits for a tailnet
 * admin. `error` is a node that stopped, with why.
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

/** A WebSocket to a host on the tailnet, dialled through this iPhone's node. It opens when made. */
export declare class TailnetSocket extends SharedObject<{
  open(): void;
  message(event: { readonly data: string | Uint8Array }): void;
  /** The last event. `code` is 1006 when the connection ended without a close code. */
  close(event: { readonly code: number; readonly reason: string }): void;
}> {
  constructor(url: string, subprotocol: string | null);
  ready(): void;
  sendText(text: string): void;
  sendBytes(bytes: Uint8Array): void;
  close(code: number, reason: string): void;
}

declare class NyteTailscaleModule extends NativeModule<{
  onStatus(status: TailnetStatus): void;
}> {
  readonly TailnetSocket: typeof TailnetSocket;
  status(): TailnetStatus;
  start(controlURL: string): Promise<void>;
  stop(): Promise<void>;
  wake(): Promise<void>;
  signIn(controlURL: string): Promise<"signedIn" | "cancelled">;
  signOut(): Promise<void>;
  probe(url: string): Promise<number | null>;
}

export const nyteTailscale = requireNativeModule<NyteTailscaleModule>("NyteTailscale");
