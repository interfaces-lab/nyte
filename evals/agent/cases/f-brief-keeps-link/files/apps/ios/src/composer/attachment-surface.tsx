import { Pressable, Text } from "react-native";
import Animated, { useAnimatedStyle, withTiming, useSharedValue } from "react-native-reanimated";

import { composerMorphFrame, type Frame } from "./attachment-morph";

const COMPOSER: Frame = { x: 12, y: 700, width: 366, height: 52, radius: 26 };
const MENU: Frame = { x: 12, y: 520, width: 366, height: 232, radius: 32 };
const ROWS = ["Photos", "Camera", "Files"] as const;

/** The attachment menu: the composer itself grows into the list of sources. */
export function AttachmentSurface({ onPick }: { onPick: (source: (typeof ROWS)[number]) => void }) {
  const progress = useSharedValue(0);
  const style = useAnimatedStyle(() => {
    const frame = composerMorphFrame(COMPOSER, MENU, progress.value);
    return {
      left: frame.x,
      top: frame.y,
      width: frame.width,
      height: frame.height,
      borderRadius: frame.radius,
    };
  });
  return (
    <Animated.View style={style}>
      <Pressable
        accessibilityLabel="Attach"
        onPress={() => {
          progress.value = withTiming(progress.value === 0 ? 1 : 0, { duration: 250 });
        }}
      >
        <Text>+</Text>
      </Pressable>
      {ROWS.map((row) => (
        <Pressable key={row} onPress={() => onPick(row)}>
          <Text>{row}</Text>
        </Pressable>
      ))}
    </Animated.View>
  );
}
