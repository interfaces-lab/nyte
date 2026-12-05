import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";
import { useReducedMotion } from "react-native-reanimated";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- Expo autolinks local modules from modules/, and the app imports them by path
import { AttachDropZoneView } from "../../modules/nyte-attach/src/nyte-attach.ts";
import { useTheme, radii } from "../ui/theme.ts";
import { useComposerContext } from "./composer-context.ts";

const RING = 2;

const FADE_MS = 160;

/**
 * The native view around the capsule that takes attachments: images, videos and files dropped on
 * it from another app, and the ones its field pastes. A ring lights the capsule while a drop it can
 * take hovers. It takes no more than the strip has room for; the rest is refused with the limit.
 */
export function ComposerDropZone({ children }: { children: ReactNode }) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const zone = useComposerContext().attachments.dropZone;

  return (
    <AttachDropZoneView
      room={zone.room}
      accepting={zone.accepting}
      onDropHover={(event) => zone.onHover(event.nativeEvent.active)}
      onReceive={(event) => zone.onReceive(event.nativeEvent)}
      style={frame.zone}
    >
      {children}
      <View
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={[
          frame.ring,
          {
            borderColor: theme.link,
            opacity: zone.hovering ? 1 : 0,
            transitionProperty: "opacity",
            transitionDuration: reduced ? 0 : FADE_MS,
          },
        ]}
      />
    </AttachDropZoneView>
  );
}

const frame = StyleSheet.create({
  zone: { flexGrow: 1, flexShrink: 1, flexBasis: 0, flexDirection: "row", alignItems: "flex-end" },
  ring: {
    ...StyleSheet.absoluteFill,
    borderWidth: RING,
    borderRadius: radii.group,
    borderCurve: "continuous",
  },
});
