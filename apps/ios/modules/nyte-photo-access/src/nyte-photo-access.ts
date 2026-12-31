import { requireNativeModule, requireNativeView } from "expo";
import type { ViewProps } from "react-native";

/** Present system photo controls and analyze a local image on request. */
export const photoAccess = requireNativeModule<{
  readonly liveTextSupported: boolean;
  showLiveText(uri: string): Promise<void>;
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
