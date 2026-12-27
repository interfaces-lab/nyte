import { requireNativeModule } from "expo";
import type { SharedObject } from "expo";

export declare class LoopbackListener extends SharedObject<{
  connection(event: { readonly id: number }): void;
  stopped(): void;
}> {
  constructor();
  listen(port: number): Promise<number>;
  read(id: number): Promise<Uint8Array | null>;
  write(id: number, bytes: Uint8Array): Promise<void>;
  end(id: number): Promise<void>;
  close(id: number, abort: boolean): Promise<void>;
  stop(): void;
}

export const nyteForward = requireNativeModule<{
  LoopbackListener: typeof LoopbackListener;
  browse(url: string): Promise<void>;
}>("NyteForward");
