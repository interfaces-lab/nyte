import { useLayoutEffect, useState } from "react";
import type { RefObject } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { TextInputInstance } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, {
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { radii, sizes, space, typeScale, useTheme } from "../ui/theme.ts";
import { useComposerContext } from "./composer-context.ts";
import { CAPSULE, STRIP } from "./composer-geometry.ts";
import { foldProgress, shouldFoldDraft } from "./draft-stack-geometry.ts";
import { StagedFileChip } from "./staged-file.tsx";
import { StagedThumb } from "./staged-thumb.tsx";

type DraftStack = ReturnType<typeof useDraftStack>;

const SETTLE = { duration: 300, dampingRatio: 1 } as const;

/** Folds the attachments independently of the home bar and the attachment menu. */
export function useDraftStack(input: RefObject<TextInputInstance | null>, rest: number) {
  const { attachments, phase, trailing, edit } = useComposerContext();
  const [folded, setFolded] = useState(false);
  const reduced = useReducedMotion();
  const progress = useSharedValue(0);
  const hasPhotos = attachments.stack.count > 0;
  const available =
    hasPhotos &&
    phase.kind === "idle" &&
    trailing.main.kind === "send" &&
    edit === undefined &&
    !attachments.surface.shown &&
    attachments.tray.phase === "hidden" &&
    !attachments.preparing &&
    attachments.leaving.size === 0;
  if (folded && !available) setFolded(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the last photo can disappear on send or when another view changes the draft
  useLayoutEffect(() => {
    const target = folded && available ? 1 : 0;
    progress.set(reduced || !hasPhotos ? target : withSpring(target, SETTLE));
  }, [available, folded, hasPhotos, progress, reduced]);

  return {
    hasPhotos,
    available,
    folded,
    progress,
    height: Math.max(rest, sizes.target + space.control),
    fold: () => {
      if (!available) return;
      input.current?.blur();
      setFolded(true);
    },
    reopen: () => {
      setFolded(false);
      input.current?.focus();
    },
    onFocus: () => setFolded(false),
  };
}

/** Keeps the expanded layout measured while its photos gather into the one-line draft. */
export function AttachmentStrip({ stack }: { stack: DraftStack }) {
  const { attachments, card, phase } = useComposerContext();
  const { progress, folded, hasPhotos } = stack;
  const { thumbs, files, surface } = attachments;
  const { strip, width } = card;
  const measured = useSharedValue(0);
  const reduced = useReducedMotion();
  const empty = thumbs.length === 0 && files.length === 0;
  const pull = useStripPull(stack);
  const submitting = phase.kind === "submitting";

  useAnimatedReaction(
    () => measured.get() * (1 - progress.get()),
    (height) => strip.set(height),
  );

  const height = useAnimatedStyle(() => ({
    height: strip.get(),
    overflow: progress.get() > 0 ? "visible" : "hidden",
  }));
  const fade = useAnimatedStyle(() => ({ opacity: Math.max(0, 1 - progress.get() * 3) }));
  const common = { amount: progress, stackHeight: stack.height, width, disabled: submitting };

  return (
    <GestureDetector gesture={pull}>
      <Animated.View
        pointerEvents={folded ? "none" : "auto"}
        accessibilityElementsHidden={folded}
        importantForAccessibility={folded ? "no-hide-descendants" : "auto"}
        style={height}
      >
        <View
          onLayout={({ nativeEvent: { layout } }) => {
            measured.set(
              reduced || empty ? layout.height : withTiming(layout.height, STRIP.timing),
            );
          }}
          style={empty ? undefined : [frame.thumbs, hasPhotos && frame.withFold]}
        >
          {thumbs.map((thumb, index) => (
            <StagedThumb
              key={thumb.key}
              {...common}
              uri={thumb.uri}
              index={index}
              depth={attachments.stack.count - index - 1}
              hidden={attachments.flight.photos.some((photo) => photo.key === thumb.key)}
              source={{
                kind: "photo",
                pending: thumb.pending,
                leaving: attachments.leaving.has(thumb.key),
                onMarkUp: () => attachments.markUp(thumb.key),
                onRemoved: () => attachments.removed(thumb.key),
              }}
              onRemove={() => attachments.remove(thumb.key)}
            />
          ))}
          {files.map((file) => {
            const index = attachments.stack.indexes.get(file.id);
            const remove = () => attachments.removeFile(file.id);
            if (index !== undefined && file.kind === "file" && file.poster !== undefined) {
              // WARNING: stored drafts distinguish local files from uploaded ones by the path field.
              const uploaded = "path" in file;
              return (
                <StagedThumb
                  key={file.id}
                  {...common}
                  uri={file.poster}
                  index={index}
                  depth={attachments.stack.count - index - 1}
                  hidden={false}
                  source={{ kind: "restored", uploaded, name: file.name }}
                  onRemove={remove}
                />
              );
            }
            return (
              <Animated.View key={file.id} style={[frame.file, fade]}>
                <StagedFileChip file={file} disabled={submitting} onRemove={remove} />
              </Animated.View>
            );
          })}
          {hasPhotos && !attachments.disabled ? (
            <Animated.View style={fade}>
              <AddMorePhotos onPress={() => surface.show("photos")} />
            </Animated.View>
          ) : null}
        </View>
        {hasPhotos ? (
          <Animated.View style={[frame.corner, fade]}>
            <FoldButton stack={stack} />
          </Animated.View>
        ) : null}
      </Animated.View>
    </GestureDetector>
  );
}

function useStripPull({ available, folded, progress, fold }: DraftStack) {
  const reduced = useReducedMotion();
  return usePanGesture({
    enabled: available && !folded,
    activeOffsetY: 10,
    failOffsetX: [-16, 16],
    maxPointers: 1,
    shouldCancelWhenOutside: false,
    onUpdate: (event) => {
      "worklet";
      if (!reduced) progress.set(foldProgress(event.translationY, STRIP.thumb));
    },
    onDeactivate: (event) => {
      "worklet";
      const amount = foldProgress(event.translationY, STRIP.thumb);
      if (!event.canceled && shouldFoldDraft(amount, event.velocityY)) scheduleOnRN(fold);
      else if (!reduced) progress.set(withSpring(0, SETTLE));
    },
  });
}

function AddMorePhotos({ onPress }: { onPress: () => void }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Add more photos"
      onPress={() => {
        haptic("selection");
        onPress();
      }}
      style={({ pressed }) => [
        frame.add,
        {
          borderColor: theme.quietRule,
          backgroundColor: pressed ? theme.buttonFill : theme.translucentCard,
        },
      ]}
    >
      <Glyph name="plus" />
    </Pressable>
  );
}

function FoldButton({ stack }: { stack: DraftStack }) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Fold draft"
      disabled={!stack.available}
      onPress={stack.fold}
      style={frame.fold}
    >
      <View style={[frame.disc, { backgroundColor: theme.buttonFill }]}>
        <Glyph
          name="chevron.down"
          size="chip"
          tone={stack.available ? "secondaryLabel" : "tertiaryLabel"}
        />
      </View>
    </Pressable>
  );
}

/** Restores the original field and its selection without replacing the Send or Stop controls. */
export function FoldedDraft({ stack, placeholder }: { stack: DraftStack; placeholder: string }) {
  const { attachments, field, trailing } = useComposerContext();
  const theme = useTheme();
  const count = attachments.thumbs.length + attachments.files.length;
  const label = count === 1 ? "1 attachment" : `${String(count)} attachments`;
  const { progress, folded, height } = stack;
  const fade = useAnimatedStyle(() => ({ opacity: Math.max(0, progress.get() * 2 - 1) }));
  const end = (sizes.target + CAPSULE.gap) * (trailing.stop === undefined ? 1 : 2);
  return (
    <Animated.View
      style={[frame.summary, { height, end }, fade]}
      pointerEvents={folded ? "auto" : "none"}
      accessibilityElementsHidden={!folded}
      importantForAccessibility={folded ? "auto" : "no-hide-descendants"}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Expand draft, ${label}`}
        accessibilityValue={{ text: field.value }}
        onPress={stack.reopen}
        style={frame.reopen}
      >
        <View
          style={[frame.badge, { backgroundColor: theme.label, borderColor: theme.groupedCard }]}
        >
          <Text maxFontSizeMultiplier={1.2} style={[frame.count, { color: theme.paper }]}>
            {count}
          </Text>
        </View>
        <Text
          numberOfLines={1}
          style={[frame.caption, { color: field.value ? theme.label : theme.secondaryLabel }]}
        >
          {field.value || placeholder}
        </Text>
      </Pressable>
    </Animated.View>
  );
}

const frame = StyleSheet.create({
  thumbs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: STRIP.gap,
    paddingTop: STRIP.inset,
    paddingStart: STRIP.inset - CAPSULE.inset,
    paddingEnd: STRIP.inset - CAPSULE.inset,
    paddingBottom: STRIP.bottom,
  },
  withFold: { paddingEnd: STRIP.inset - CAPSULE.inset + STRIP.foldWidth },
  file: { maxWidth: "100%" },
  add: {
    width: STRIP.thumb,
    height: STRIP.thumb,
    borderWidth: 1,
    borderStyle: "dashed",
    borderRadius: STRIP.radius,
    alignItems: "center",
    justifyContent: "center",
  },
  corner: { position: "absolute", top: STRIP.inset, end: 0 },
  fold: {
    width: STRIP.foldWidth,
    height: sizes.target,
    alignItems: "center",
    justifyContent: "center",
  },
  disc: {
    width: 30,
    height: 30,
    borderRadius: radii.capsule,
    alignItems: "center",
    justifyContent: "center",
  },
  summary: { position: "absolute", start: 0, bottom: 0 },
  reopen: { flex: 1, paddingStart: STRIP.thumb, justifyContent: "center" },
  caption: { fontSize: typeScale.body.fontSize, lineHeight: typeScale.body.lineHeight },
  badge: {
    position: "absolute",
    start: 34,
    top: 2,
    minWidth: 20,
    minHeight: 20,
    borderRadius: radii.capsule,
    borderWidth: 1.5,
    paddingHorizontal: 3,
    justifyContent: "center",
    alignItems: "center",
  },
  count: { fontSize: typeScale.stamp.fontSize, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
