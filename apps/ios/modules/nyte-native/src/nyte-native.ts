import { requireNativeModule } from "expo";
import type { NativeModule } from "expo";

declare class NyteNativeModule extends NativeModule<{
  onKeyCommand(event: { command: string }): void;
}> {
  haptic(kind: string): void;
  setKeyCommands(commands: string[]): void;
  cachedHostFile(key: string, name: string): string | null;
  rememberUpload(source: string, key: string, name: string, size: number): void;
  startHostFile(key: string, name: string): string;
  appendHostFile(partial: string, bytes: Uint8Array): Promise<void>;
  commitHostFile(partial: string, name: string): string;
  discardHostFile(partial: string): void;
  cachedImage(
    file: string,
    maxPixels: number,
  ): Promise<{ width: number; height: number; display: string }>;
}

export const nyteNative = requireNativeModule<NyteNativeModule>("NyteNative");
