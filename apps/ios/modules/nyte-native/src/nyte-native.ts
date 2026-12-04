import { requireOptionalNativeModule } from "expo";
import type { NativeModule } from "expo";

declare class NyteNativeModule extends NativeModule<{
  onKeyCommand(event: { command: string }): void;
}> {
  haptic(kind: string): void;
  setKeyCommands(commands: string[]): void;
}

export const nyteNative = requireOptionalNativeModule<NyteNativeModule>("NyteNative");
