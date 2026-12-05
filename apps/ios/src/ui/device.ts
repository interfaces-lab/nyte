import { Platform } from "react-native";

/** What the person is holding, as the app's words name it: "iPad" or "iPhone". */
export const DEVICE: "iPad" | "iPhone" =
  Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";
