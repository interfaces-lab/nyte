import { requireNativeModule, requireNativeView } from "expo";
import type { ViewProps } from "react-native";

export const photoAccess = requireNativeModule<{
  presentLimitedPicker(): Promise<void>;
}>("NytePhotoAccess");

export type PhotoPeekProps = ViewProps & {
  asset: string;
  actionTitle: string;
  actionSymbol: string;
  actionEnabled: boolean;
  onPeekAction?: () => void;
};

export const PhotoPeekView = requireNativeView<PhotoPeekProps>("NytePhotoAccess");
