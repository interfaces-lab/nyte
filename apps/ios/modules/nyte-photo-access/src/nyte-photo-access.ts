import { requireNativeModule, requireNativeView } from "expo";
import type { ViewProps } from "react-native";

export const photoAccess = requireNativeModule<{
  presentLimitedPicker(): Promise<void>;
}>("NytePhotoAccess");

export type PhotoPeekProps = ViewProps & {
  /** The library item's `ph://` id. */
  asset: string;
  /** The one action under the preview, such as "Add to Message". */
  actionTitle: string;
  /** The SF Symbol beside it. */
  actionSymbol: string;
  actionEnabled: boolean;
  /** The action was chosen; it fires once the menu has closed. */
  onPeekAction?: () => void;
};

/**
 * A view whose long press lifts a library photo or video out of it, previewed full size over a
 * blur with one action under it. A tap outside, a swipe down or VoiceOver's escape puts it back.
 */
export const PhotoPeekView = requireNativeView<PhotoPeekProps>("NytePhotoAccess");
