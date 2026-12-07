import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";

type Haptic = "light" | "medium" | "rigid" | "selection" | "success" | "warning" | "error";

/** Plays a system haptic. Does nothing where the hardware is missing. */
export function haptic(kind: Haptic) {
  nyteNative.haptic(kind);
}
