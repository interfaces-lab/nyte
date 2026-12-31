import { requireNativeModule } from "expo";
import type { NativeModule, SharedObject } from "expo";
import { makeTailnetHttp } from "./tailnet-http.ts";

export type TailnetStatus =
  | { readonly state: "stopped" }
  | { readonly state: "starting" }
  | { readonly state: "needsLogin"; readonly authURL?: string }
  | { readonly state: "needsApproval" }
  | {
      readonly state: "running";
      readonly name: string;
      readonly tailnet: string;
      readonly login: string;
    }
  | { readonly state: "error"; readonly message: string };

export declare class TailnetSocket extends SharedObject<{
  open(): void;
  message(event: { readonly data: string | Uint8Array }): void;
  close(event: { readonly code: number; readonly reason: string }): void;
}> {
  constructor(url: string, subprotocol: string | null, inflates: boolean);
  ready(): void;
  sendText(text: string): void;
  sendBytes(bytes: Uint8Array): void;
  close(code: number, reason: string): void;
}

export interface TailnetAnswer {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body?: Uint8Array;
  readonly uri?: string;
}

export declare class TailnetTransfer extends SharedObject<{
  progress(event: { readonly bytes: number; readonly total: number }): void;
}> {
  constructor();
  fetch(
    url: string,
    method: string,
    headers: Readonly<Record<string, string>>,
    body: Uint8Array | null,
  ): Promise<TailnetAnswer>;
  upload(
    url: string,
    method: string,
    headers: Readonly<Record<string, string>>,
    file: string,
  ): Promise<TailnetAnswer>;
  download(
    url: string,
    headers: Readonly<Record<string, string>>,
    destination: string | null,
  ): Promise<TailnetAnswer>;
  cancel(): void;
}

declare class NyteTailscaleModule extends NativeModule<{
  onStatus(status: TailnetStatus): void;
  onReturn(): void;
}> {
  readonly TailnetSocket: typeof TailnetSocket;
  readonly TailnetTransfer: typeof TailnetTransfer;
  status(): TailnetStatus;
  start(controlURL: string): Promise<void>;
  stop(): Promise<void>;
  wake(awayMs: number): Promise<void>;
  signIn(controlURL: string): Promise<"signedIn" | "cancelled">;
  signOut(): Promise<void>;
  forgetLaunch(): void;
  probe(url: string): Promise<number | null>;
}

export const nyteTailscale = requireNativeModule<NyteTailscaleModule>("NyteTailscale");

export const tailnetHttp = makeTailnetHttp(() => new nyteTailscale.TailnetTransfer());
