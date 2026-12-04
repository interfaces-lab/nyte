import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { css, html } from "react-strict-dom";
import { AttachmentThumb } from "../media/attachment-thumb.tsx";
import type { StagedImage } from "../media/attachments.ts";
import { crossfadeTiming } from "../ui/motion.ts";
import { useTheme, sizes, radii } from "../ui/theme.ts";
import { STRIP } from "./composer-geometry.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";

const REMOVE = { size: 22, ring: 2, offset: -6, mark: 9 } as const;

const REMOVE_SLOP = (sizes.target - REMOVE.size) / 2;

export function ComposerAttachment({
  image,
  index,
  hidden,
  disabled,
  onAnnotate,
  onRemove,
}: {
  image: StagedImage;
  index: number;
  hidden: boolean;
  disabled: boolean;
  onAnnotate: () => void;
  onRemove: () => void;
}) {
  const theme = useTheme();
  const reduced = useReducedMotion();
  const [landing] = useState(hidden);
  const enter = useSharedValue(landing ? 1 : 0);
  const collapse = useSharedValue(1);
  const removing = useRef(false);

  useMountEffect(() => {
    if (landing) return;
    enter.set(
      reduced
        ? withTiming(1, crossfadeTiming)
        : withSpring(1, { damping: 16, stiffness: 140, mass: 0.7 }),
    );
  });

  const style = useAnimatedStyle(() =>
    reduced
      ? { width: STRIP.thumb, opacity: enter.get() * collapse.get() }
      : {
          width: STRIP.thumb * collapse.get(),
          marginRight: -STRIP.gap * (1 - collapse.get()),
          opacity: enter.get() * collapse.get(),
          transform: [{ scale: (0.7 + 0.3 * enter.get()) * (0.6 + 0.4 * collapse.get()) }],
        },
  );

  return (
    <Animated.View style={[frame.thumb, style]}>
      <View style={[frame.fill, hidden && frame.hidden]}>
        <html.button
          aria-label={`Annotate photo ${index + 1}`}
          disabled={disabled}
          onClick={onAnnotate}
          style={styles.imageButton}
        >
          <AttachmentThumb image={image} alt={`Attached photo ${index + 1}`} style={styles.image} />
        </html.button>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove photo ${index + 1}`}
          disabled={disabled}
          hitSlop={REMOVE_SLOP}
          onPress={() => {
            if (removing.current) return;
            removing.current = true;
            const removed = (finished?: boolean) => {
              "worklet";

              if (finished === true) scheduleOnRN(onRemove);
            };

            collapse.set(
              withTiming(
                0,
                reduced ? crossfadeTiming : { duration: 240, easing: Easing.inOut(Easing.cubic) },
                removed,
              ),
            );
          }}
          style={[
            frame.remove,
            {
              backgroundColor: theme.mediaControl,
              boxShadow: `0 0 0 ${String(REMOVE.ring)}px ${theme.groupedCard}`,
            },
          ]}
        >
          <SymbolView name="xmark" size={REMOVE.mark} weight="bold" tintColor={theme.inkOnSolid} />
        </Pressable>
      </View>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  thumb: { height: STRIP.thumb },
  fill: { width: "100%", height: "100%" },
  hidden: { opacity: 0 },
  remove: {
    position: "absolute",
    top: REMOVE.offset,
    end: REMOVE.offset,
    width: REMOVE.size,
    height: REMOVE.size,
    borderRadius: radii.capsule,
    alignItems: "center",
    justifyContent: "center",
  },
});

const styles = css.create({
  imageButton: {
    width: "100%",
    height: "100%",
    borderWidth: 0,
    padding: 0,
    backgroundColor: "transparent",
  },
  image: { width: "100%", height: "100%", borderRadius: STRIP.radius, objectFit: "cover" },
});
