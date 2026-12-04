import { requireOptionalNativeModule } from "expo";

export interface NetworkPath {
  readonly satisfied: boolean;
  readonly interface: "wifi" | "cellular" | "wired" | "other" | "none";
  readonly expensive: boolean;
}

/** Missing until the native build includes the module; the app then reconnects on foreground only. */
export const networkPaths = requireOptionalNativeModule<{
  addListener(event: "onChange", listener: (path: NetworkPath) => void): { remove(): void };
}>("NyteNetwork");
