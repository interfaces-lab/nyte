import { nyteNative } from "../../modules/nyte-native/src/nyte-native.ts";

type Haptic = "light" | "medium" | "rigid" | "selection" | "success" | "warning" | "error";

export function haptic(kind: Haptic) {
  nyteNative.haptic(kind);
}
