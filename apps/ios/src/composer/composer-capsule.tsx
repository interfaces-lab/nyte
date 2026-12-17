import { useEffect, useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  I18nManager,
  Pressable,
  StyleSheet,
  TextInput,
  View,
  useColorScheme,
  useWindowDimensions,
} from "react-native";
import type { TextInputInstance, ViewInstance } from "react-native";
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedReaction,
  useAnimatedStyle,
  useReducedMotion,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { html, css } from "react-strict-dom";
import { GlassSurface } from "../ui/glass.tsx";
import { ACCESSIBILITY_FONT_SCALE } from "../ui/row.tsx";
import {
  useTheme,
  iconSizes,
  sizes,
  space,
  typeScale,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import { sentImage } from "../media/staged-photos.ts";
import { AddButton } from "./add-button.tsx";
import { AttachmentSurface, FlyingPhoto } from "./attachment-surface.tsx";
import { useComposerContext } from "./composer-context.ts";
import { ADD, CAPSULE, FIELD, STRIP, cardTop } from "./composer-geometry.ts";
import { WAVEFORM_LEVELS, formatElapsed, waveHeight } from "./dictation.ts";
import { HoldTray } from "./hold-tray.tsx";
import { StagedFileChip } from "./staged-file.tsx";
import { StagedThumb } from "./staged-thumb.tsx";
import { TrailingAction } from "./trailing-action.tsx";

const WAVE = { bar: 2, gap: 2 } as const;

const WAVE_INDICES = Array.from({ length: WAVEFORM_LEVELS }, (_, index) => index);

const REMEASURE_NUDGE = 0.01;

const MAX_INPUT_VIEWPORT_SHARE = 0.28;

/**
 * The input, with + and the trailing control on its line at rest. While composing, the text takes
 * the whole line and +, the model and folder chips and Send share the line under it. The field
 * stays the first child of one view either way, so it keeps focus as the layout changes.
 */
export function ComposerCapsule({
  placeholder,
  options,
  onPlace,
}: {
  placeholder: string;
  options: ReactNode;
  onPlace: (left: number, width: number) => void;
}) {
  const composer = useComposerContext();
  const window = useWindowDimensions();
  const largeText = window.fontScale >= ACCESSIBILITY_FONT_SCALE;
  const card = composer.card;
  const body = card.body;
  const surface = composer.attachments.surface;
  const screenFocused = composer.field.screenFocused;
  const capsule = useRef<ViewInstance>(null);

  const measureCapsule = useEffectEvent(() => {
    capsule.current?.measureInWindow((left, _top, width) => {
      if (width > 0) onPlace(left, width);
    });
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- re-measures window coordinates after push transitions and rotations
  useEffect(() => {
    if (!screenFocused) return;
    const frameId = requestAnimationFrame(() => measureCapsule());

    return () => cancelAnimationFrame(frameId);
  }, [window.width, window.height, screenFocused]);

  const reduced = useReducedMotion();
  const [panelTransforming, setPanelTransforming] = useState(false);

  useAnimatedReaction(
    () => surface.extend.get() > (reduced ? 0.5 : 0.12),
    (now, before) => {
      if (now !== before) scheduleOnRN(setPanelTransforming, now);
    },
  );
  // WARNING: never set pointerEvents="none" on an ancestor of Field; RCTViewComponentView maps it to userInteractionEnabled=NO, which forces RCTUITextView to resign first responder and dismisses the keyboard hosting OverKeyboardView.
  const panelSuppressed = surface.shown && panelTransforming;

  const transformScaleStyle = useAnimatedStyle(() => {
    const ext = surface.extend.get();

    return {
      transform: [{ scale: reduced ? 1 : 1 - 0.04 * ext }],
    };
  });

  const innerFadeStyle = useAnimatedStyle(() => ({
    opacity: interpolate(
      surface.extend.get(),
      reduced ? [0, 0.5] : [0, 0.35],
      [1, 0],
      Extrapolation.CLAMP,
    ),
  }));

  const windowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -cardTop(card) }],
  }));
  const windowFrame = { left: -card.left, width: card.windowWidth, height: card.windowHeight };

  return (
    <View
      ref={capsule}
      style={frame.capsule}
      onAccessibilityEscape={composer.attachments.dismiss}
      onLayout={() =>
        capsule.current?.measureInWindow((left, _top, width) => {
          if (width > 0) onPlace(left, width);
        })
      }
    >
      <Animated.View
        accessibilityElementsHidden={panelSuppressed}
        importantForAccessibility={panelSuppressed ? "no-hide-descendants" : "auto"}
        style={transformScaleStyle}
      >
        <GlassSurface
          variant={composer.expanded ? "capsule" : "compact"}
          suppressed={panelSuppressed}
        >
          <Animated.View style={[frame.inside, innerFadeStyle]}>
            <AttachmentStrip />
            <View onLayout={(event) => body.set(event.nativeEvent.layout.height)}>
              {composer.dictation.recording ? <DictationLine /> : null}
              <View style={composer.expanded ? undefined : frame.inline}>
                <Field placeholder={placeholder} />
                {composer.expanded ? (
                  <View style={frame.controls}>
                    <AddButton />
                    <View style={[frame.options, largeText && frame.optionsColumn]}>{options}</View>
                    <TrailingAction />
                  </View>
                ) : (
                  <>
                    <View style={frame.leading}>
                      <AddButton />
                    </View>
                    <View style={frame.trailing}>
                      <TrailingAction />
                    </View>
                  </>
                )}
              </View>
            </View>
          </Animated.View>
        </GlassSurface>
      </Animated.View>
      <Animated.View pointerEvents="box-none" style={[frame.window, windowFrame, windowStyle]}>
        <HoldTray />
        {surface.shown ? null : <FlyingPhoto />}
      </Animated.View>
      {surface.shown ? <AttachmentSurface /> : null}
    </View>
  );
}

function AttachmentStrip() {
  const { attachments, card, phase } = useComposerContext();
  const strip = card.strip;
  const height = useAnimatedStyle(() => ({ height: strip.get() }));
  const submitting = phase.kind === "submitting";
  const flying = attachments.flight.photo?.key;

  const thumbs = [
    ...attachments.photos.map((photo) => ({
      key: photo.id,
      uri: sentImage(photo).uri,
      pending: false,
    })),
    ...attachments.pending.map((photo) => ({ key: photo.key, uri: photo.uri, pending: true })),
  ];

  const empty = thumbs.length === 0 && attachments.files.length === 0;

  return (
    <Animated.View style={[frame.strip, height]}>
      <View
        onLayout={(event) => strip.set(withTiming(event.nativeEvent.layout.height, STRIP.timing))}
        style={empty ? undefined : frame.thumbs}
      >
        {thumbs.map((thumb, index) => (
          <StagedThumb
            key={thumb.key}
            uri={thumb.uri}
            index={index}
            hidden={flying === thumb.key}
            pending={thumb.pending}
            leaving={attachments.leaving.has(thumb.key)}
            disabled={submitting}
            onMarkUp={() => attachments.markUp(thumb.key)}
            onRemove={() => attachments.remove(thumb.key)}
            onRemoved={() => attachments.removed(thumb.key)}
          />
        ))}
        {attachments.files.map((file) => (
          <StagedFileChip
            key={file.id}
            file={file}
            disabled={submitting}
            onRemove={() => attachments.removeFile(file.id)}
          />
        ))}
      </View>
    </Animated.View>
  );
}

function DictationLine() {
  const theme = useTheme();
  const dictation = useComposerContext().dictation;

  return (
    <View
      style={frame.dictation}
      accessibilityLabel={`Dictating, ${formatElapsed(dictation.elapsed)}`}
    >
      <html.span style={[textStyles.code, textTones.secondaryLabel, styles.elapsed]}>
        {formatElapsed(dictation.elapsed)}
      </html.span>
      <View style={frame.waveform} pointerEvents="none">
        {WAVE_INDICES.map((index) => (
          <WaveBar key={index} index={index} levels={dictation.levels} color={theme.link} />
        ))}
      </View>
    </View>
  );
}

function WaveBar({
  index,
  levels,
  color,
}: {
  index: number;
  levels: SharedValue<readonly number[]>;
  color: string;
}) {
  const barStyle = useAnimatedStyle(() => {
    const sample = levels.get()[index];

    return {
      height: sample === undefined ? 2 : waveHeight(sample),
      opacity: sample === undefined ? 0 : 1,
    };
  });

  return <Animated.View style={[frame.waveBar, { backgroundColor: color }, barStyle]} />;
}

function Field({ placeholder }: { placeholder: string }) {
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const window = useWindowDimensions();
  const fontScale = window.fontScale;
  const composer = useComposerContext();
  const field = composer.field;
  const dictating = composer.phase.kind === "dictating";
  const lineHeight = typeScale.body.lineHeight * fontScale;
  const verticalPad = FIELD.textBlock;
  const minHeight = Math.max(sizes.target, lineHeight + verticalPad * 2);
  const maxTextHeight = Math.min(
    lineHeight * CAPSULE.maxLines,
    Math.max(lineHeight * 2, window.height * MAX_INPUT_VIEWPORT_SHARE),
  );
  const maxHeight = maxTextHeight + verticalPad * 2;
  const input = useRef<TextInputInstance>(null);
  const placed = field.placedCaret;
  const typed = useRef(field.value);
  const [remeasure, setRemeasure] = useState(false);

  const clearPlacedCaret = useEffectEvent(() => field.onPlacedCaret());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- blurs any detached/unfocused tab's TextInput so hidden tabs never retain iOS First Responder
  useEffect(() => {
    if (!field.screenFocused) {
      input.current?.blur();
    }
  }, [field.screenFocused]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- places the TextInput caret and fixes its height before paint
  useLayoutEffect(() => {
    if (!field.screenFocused) return;

    if (placed !== undefined && field.value === placed.draft) {
      const targetCaret = placed.caret;
      const frameId = requestAnimationFrame(() => {
        input.current?.setSelection(targetCaret, targetCaret);
      });
      clearPlacedCaret();

      if (field.value !== typed.current) {
        typed.current = field.value;
        setRemeasure((current) => !current);
      }

      return () => cancelAnimationFrame(frameId);
    }

    // WARNING: React Native sizes a value set from JS by the field's last typed text, so nudge minHeight to lay it out again.
    if (field.value !== typed.current) {
      typed.current = field.value;
      setRemeasure((current) => !current);
    }

    return undefined;
  }, [placed, field.value, field.screenFocused]);

  const focusField = () => {
    if (field.editable) input.current?.focus();
  };

  return (
    <Pressable
      accessible={false}
      style={[frame.field, composer.expanded && frame.fieldStacked]}
      onPress={focusField}
    >
      <TextInput
        ref={input}
        style={[
          frame.input,
          {
            paddingTop: Math.max(0, verticalPad - 1),
            paddingBottom: verticalPad + 1,
            height: composer.expanded ? undefined : minHeight,
            minHeight: minHeight + (remeasure ? REMEASURE_NUDGE : 0),
            maxHeight,
            textAlign:
              !composer.expanded && field.value === ""
                ? "center"
                : I18nManager.isRTL
                  ? "right"
                  : "left",
            color: dictating ? theme.link : theme.label,
          },
        ]}
        value={field.value}
        onChangeText={(text) => {
          typed.current = text;
          field.onChangeText(text);
        }}
        onSelectionChange={(event) => field.onSelectionChange(event.nativeEvent.selection.end)}
        onFocus={field.onFocus}
        onBlur={field.onBlur}
        placeholder={placeholder}
        placeholderTextColor={theme.secondaryLabel}
        selectionColor={theme.link}
        editable={field.editable}
        multiline
        submitBehavior="newline"
        returnKeyType="default"
        keyboardAppearance={dark ? "dark" : "light"}
        accessibilityLabel={placeholder}
      />
    </Pressable>
  );
}

const frame = StyleSheet.create({
  capsule: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  hiddenCapsule: { opacity: 0 },
  window: { position: "absolute", top: 0 },
  inside: { paddingHorizontal: CAPSULE.inset },
  strip: { overflow: "hidden" },
  thumbs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: STRIP.gap,
    paddingTop: STRIP.inset,
    paddingStart: STRIP.inset - CAPSULE.inset,
    paddingEnd: STRIP.inset - CAPSULE.inset,
    paddingBottom: STRIP.bottom,
  },
  dictation: {
    flexDirection: "row",
    alignItems: "center",
    gap: CAPSULE.gap * 2,
    paddingStart: FIELD.inline,
    paddingTop: FIELD.textBlock,
  },
  waveform: {
    flexDirection: "row",
    alignItems: "center",
    gap: WAVE.gap,
    height: iconSizes.status,
    overflow: "hidden",
  },
  waveBar: { width: WAVE.bar, borderRadius: WAVE.bar / 2 },
  inline: {
    paddingStart: sizes.target + space.tight,
    paddingEnd: sizes.target + space.tight,
  },
  leading: { position: "absolute", start: 0, bottom: 0 },
  trailing: { position: "absolute", end: 0, bottom: 0 },
  controls: { flexDirection: "row", alignItems: "center", gap: space.tight },
  options: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    overflow: "hidden",
  },
  optionsColumn: {
    flexDirection: "column",
    alignItems: "stretch",
    gap: space.control,
    paddingVertical: space.control,
  },
  fieldStacked: { paddingHorizontal: (sizes.target - ADD.glyph - space.tight) / 2 },
  field: {
    alignSelf: "stretch",
    minWidth: 0,
    minHeight: sizes.target,
    justifyContent: "center",
    paddingHorizontal: space.tight / 2,
  },
  input: {
    minWidth: 0,
    fontSize: typeScale.body.fontSize,
    lineHeight: typeScale.body.lineHeight,
    paddingHorizontal: 0,
    textAlignVertical: "top",
    alignSelf: "stretch",
  },
});

const styles = css.create({
  elapsed: { fontVariant: "tabular-nums" },
});
