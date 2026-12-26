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
  useDerivedValue,
  useReducedMotion,
  useSharedValue,
  withSpring,
  withTiming,
} from "react-native-reanimated";
import type { SharedValue } from "react-native-reanimated";
import { useKeyboardHandler } from "react-native-keyboard-controller";
import { scheduleOnRN } from "react-native-worklets";
import { html, css } from "react-strict-dom";
import { BAR_BUTTON, BAR_INSET, useComposerFold } from "../inbox/composer-fold.tsx";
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
import { ADD, CAPSULE, FIELD, OPEN, STRIP, cardTop } from "./composer-geometry.ts";
import { WAVEFORM_LEVELS, formatElapsed, waveHeight } from "./dictation.ts";
import { HoldTray } from "./hold-tray.tsx";
import { StagedFileChip } from "./staged-file.tsx";
import { StagedThumb } from "./staged-thumb.tsx";
import { TrailingActions } from "./trailing-action.tsx";

const WAVE = { bar: 2, gap: 2 } as const;

const WAVE_INDICES = Array.from({ length: WAVEFORM_LEVELS }, (_, index) => index);

const REMEASURE_NUDGE = 0.01;

const SHRUNK = sizes.target + space.tight;

const SHRINK_FADE = 0.3;

const MAX_INPUT_VIEWPORT_SHARE = 0.28;

const FIELD_INSET = (sizes.target - ADD.glyph - space.tight) / 2;

const SLIDE = sizes.target + space.tight - FIELD_INSET;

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

  const { expanded } = composer;
  const fold = useComposerFold();
  const amount = fold?.amount;
  const folded = fold?.folded === true;
  const foldedWidth = BAR_BUTTON + BAR_INSET;
  const busy = expanded || composer.status !== undefined || surface.shown;

  const holdOpen = useEffectEvent((held: boolean) => fold?.hold(held));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- a draft, an open panel or a note keeps the composer open over the home bar
  useEffect(() => {
    if (!screenFocused || !busy) return;
    holdOpen(true);

    return () => holdOpen(false);
  }, [screenFocused, busy]);

  const rest = fieldRestHeight(window.fontScale);
  const drop = space.control + (rest + SHRUNK) / 2;
  const open = useSharedValue(expanded ? 1 : 0);
  const pressed = useSharedValue(0);
  const touched = useSharedValue(0);
  const text = useSharedValue(rest);
  const controls = useSharedValue<number>(sizes.target);

  const target = useRef(expanded);

  const spring = (opens: boolean) => {
    if (target.current === opens) return;
    target.current = opens;
    const to = opens ? 1 : 0;
    open.set(reduced ? to : withSpring(to, OPEN.spring));
  };

  const follow = useEffectEvent(spring);

  useKeyboardHandler(
    {
      onStart: (event) => {
        "worklet";
        if (event.height <= 0 || Date.now() - touched.get() > OPEN.touchMs) return;
        touched.set(0);
        open.set(reduced ? 1 : withSpring(1, OPEN.spring));
      },
    },
    [reduced],
  );

  // oxlint-disable-next-line nyte-code/no-direct-effect -- follows a draft, a dictation or a blur; focus springs it open before this render
  useLayoutEffect(() => follow(expanded), [expanded]);

  const height = useDerivedValue(() =>
    interpolate(open.get(), [0, 1], [rest, text.get() + controls.get()]),
  );

  useAnimatedReaction(
    () => height.get(),
    (next) => body.set(next),
  );

  const transformScaleStyle = useAnimatedStyle(() => {
    const ext = surface.extend.get();
    const swell = interpolate(pressed.get(), [0, 1], [1, OPEN.pressedScale]);

    const by = amount?.get() ?? 0;

    return {
      marginStart: by * (card.width - foldedWidth),
      marginEnd: by * BAR_INSET,
      transform: [{ translateY: by * drop }, { scale: reduced ? 1 : (1 - 0.04 * ext) * swell }],
    };
  });

  const bodyStyle = useAnimatedStyle(() => ({ height: height.get() }));

  const fieldStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(open.get(), [0, 1], [I18nManager.isRTL ? -SLIDE : SLIDE, 0]) },
    ],
  }));

  const optionsStyle = useAnimatedStyle(() => ({
    opacity: interpolate(open.get(), [OPEN.optionsFrom, 1], [0, 1], Extrapolation.CLAMP),
  }));

  const swell = (down: boolean) => {
    touched.set(Date.now());
    pressed.set(withTiming(down ? 1 : 0, OPEN.press));
  };

  const innerFadeStyle = useAnimatedStyle(() => ({
    opacity:
      interpolate(
        surface.extend.get(),
        reduced ? [0, 0.5] : [0, 0.35],
        [1, 0],
        Extrapolation.CLAMP,
      ) * interpolate(amount?.get() ?? 0, [0, SHRINK_FADE], [1, 0], Extrapolation.CLAMP),
  }));

  const windowStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: -cardTop(card) }],
  }));
  const windowFrame = { left: -card.left, width: card.windowWidth, height: card.windowHeight };

  return (
    <View
      ref={capsule}
      pointerEvents="box-none"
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
        <GlassSurface suppressed={panelSuppressed || folded}>
          <Animated.View style={[frame.inside, innerFadeStyle]}>
            <AttachmentStrip />
            <Animated.View style={[frame.body, bodyStyle]}>
              <Animated.View
                onLayout={(event) => text.set(event.nativeEvent.layout.height)}
                style={[frame.text, fieldStyle]}
              >
                {composer.dictation.recording ? <DictationLine /> : null}
                <Field placeholder={placeholder} onPress={swell} onFocus={() => spring(true)} />
              </Animated.View>
              <View
                pointerEvents="box-none"
                onLayout={(event) => controls.set(event.nativeEvent.layout.height)}
                style={[frame.controls, largeText && frame.controlsLarge]}
              >
                <AddButton />
                <Animated.View
                  pointerEvents={expanded ? "auto" : "none"}
                  accessibilityElementsHidden={!expanded}
                  importantForAccessibility={expanded ? "auto" : "no-hide-descendants"}
                  style={[frame.options, largeText && frame.optionsColumn, optionsStyle]}
                >
                  {options}
                </Animated.View>
                <TrailingActions />
              </View>
            </Animated.View>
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

function fieldRestHeight(fontScale: number): number {
  return Math.max(sizes.target, typeScale.body.lineHeight * fontScale + FIELD.textBlock * 2);
}

function Field({
  placeholder,
  onPress,
  onFocus,
}: {
  placeholder: string;
  onPress: (down: boolean) => void;
  onFocus: () => void;
}) {
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const window = useWindowDimensions();
  const fontScale = window.fontScale;
  const composer = useComposerContext();
  const field = composer.field;
  const dictating = composer.phase.kind === "dictating";
  const lineHeight = typeScale.body.lineHeight * fontScale;
  const verticalPad = FIELD.textBlock;
  const minHeight = fieldRestHeight(fontScale);
  const maxTextHeight = Math.min(
    lineHeight * CAPSULE.maxLines,
    Math.max(lineHeight * 2, window.height * MAX_INPUT_VIEWPORT_SHARE),
  );
  const maxHeight = maxTextHeight + verticalPad * 2;
  const input = useRef<TextInputInstance>(null);
  const fold = useComposerFold();
  const placed = field.placedCaret;
  const typed = useRef(field.value);
  const [remeasure, setRemeasure] = useState(false);

  const offerField = useEffectEvent((focus: () => void) => fold?.offerField(focus));

  // oxlint-disable-next-line nyte-code/no-direct-effect -- the home bar's compose button focuses the field on screen
  useEffect(() => {
    if (!field.screenFocused) return;

    return offerField(() => input.current?.focus());
  }, [field.screenFocused]);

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
      style={[
        frame.field,
        !composer.expanded && frame.fieldResting,
        !composer.expanded && composer.trailing.stop !== undefined && frame.fieldBesideStop,
      ]}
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
            textAlign: I18nManager.isRTL ? "right" : "left",
            color: dictating ? theme.link : theme.label,
          },
        ]}
        value={field.value}
        onChangeText={(text) => {
          typed.current = text;
          field.onChangeText(text);
        }}
        onSelectionChange={(event) => field.onSelectionChange(event.nativeEvent.selection.end)}
        onPressIn={() => onPress(true)}
        onPressOut={() => onPress(false)}
        onFocus={() => {
          onFocus();
          field.onFocus();
        }}
        onBlur={field.onBlur}
        placeholder={placeholder}
        placeholderTextColor={theme.secondaryLabel}
        selectionColor={theme.accent}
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
  body: { overflow: "hidden" },
  text: { position: "absolute", top: 0, start: 0, end: 0 },
  controls: {
    position: "absolute",
    start: 0,
    end: 0,
    bottom: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.tight,
  },
  controlsLarge: { alignItems: "flex-end" },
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
  field: {
    alignSelf: "stretch",
    minWidth: 0,
    minHeight: sizes.target,
    justifyContent: "center",
    paddingHorizontal: FIELD_INSET,
  },
  fieldResting: { paddingEnd: SLIDE + sizes.target },
  fieldBesideStop: { paddingEnd: SLIDE + sizes.target * 2 + space.tight },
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
