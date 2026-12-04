// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";

export type Haptic = "light" | "medium" | "rigid" | "selection" | "success" | "warning" | "error";

/** Plays a system haptic. Does nothing where the native module or the hardware is missing. */
export function haptic(kind: Haptic) {
  nyteNative?.haptic(kind);
}
