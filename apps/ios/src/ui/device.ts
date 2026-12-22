import { Platform } from "react-native";

export const DEVICE: "iPad" | "iPhone" =
  Platform.OS === "ios" && Platform.isPad ? "iPad" : "iPhone";
