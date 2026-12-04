import { requireNativeModule } from "expo";

export const networkPaths = requireNativeModule<{
  addListener(
    event: "onChange",
    listener: (path: { readonly satisfied: boolean }) => void,
  ): { remove(): void };
}>("NyteNetwork");
