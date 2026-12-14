import { requireNativeModule } from "expo";
import type { SharedObject } from "expo";

/**
 * A port on this phone's loopback, on 127.0.0.1. Each connection a browser makes to it arrives as
 * `connection`; its bytes move with `read`, `write` and `end` until `close`.
 */
export declare class LoopbackListener extends SharedObject<{
  connection(event: { readonly id: number }): void;
}> {
  constructor();
  /** Listens on `port`, or a free one for 0, and resolves with it. Rejects when the port is taken here. */
  listen(port: number): Promise<number>;
  /** The next bytes the browser sent, or null once it sent its last. Nothing is read until asked. */
  read(id: number): Promise<Uint8Array | null>;
  /** Resolves once the system took all of `bytes`. */
  write(id: number, bytes: Uint8Array): Promise<void>;
  /** Says nothing more comes, as a TCP half-close does. */
  end(id: number): void;
  /** Closes the connection; `abort` resets it instead. */
  close(id: number, abort: boolean): void;
  stop(): void;
}

/**
 * `browse` shows an http(s) page in Safari inside the app, which keeps the app in front and its
 * listeners up, and resolves when the person closes it.
 */
export const nyteForward = requireNativeModule<{
  LoopbackListener: typeof LoopbackListener;
  browse(url: string): Promise<void>;
}>("NyteForward");
