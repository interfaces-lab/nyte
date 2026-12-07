import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import type { ReactNode } from "react";
import { StyleSheet, TextInput, View, useColorScheme, useWindowDimensions } from "react-native";
import type { TextInputInstance, ViewInstance } from "react-native";
import Animated, { useAnimatedStyle, withTiming } from "react-native-reanimated";
import { html, css } from "react-strict-dom";
import { GlassSurface } from "../ui/glass.tsx";
import { useTheme, iconSizes, space, typeScale, textStyles, textTones } from "../ui/theme.ts";
import { sentImage } from "../media/staged-photos.ts";
import { AddButton } from "./add-button.tsx";
import { AttachmentSurface, FlyingPhoto } from "./attachment-surface.tsx";
import { useComposerContext } from "./composer-context.ts";
import { CAPSULE, FIELD, STRIP, cardTop } from "./composer-geometry.ts";
import { formatElapsed, waveHeight } from "./dictation.ts";
import { HoldTray } from "./hold-tray.tsx";
import { StagedFileChip } from "./staged-file.tsx";
import { StagedThumb } from "./staged-thumb.tsx";
import { TrailingAction } from "./trailing-action.tsx";

const WAVE = { bar: 2, gap: 2 } as const;

const REMEASURE_NUDGE = 0.01;

/**
 * The composer's one glass capsule: staged photos and files on top, then the field across the
 * capsule, then the controls line: the +, the `options` such as the model, and the trailing slot.
 * The controls stay on the bottom line as the field grows. A tap on the +
 * opens the attachment surface, a separate glass shape over the capsule and the keyboard, and the
 * capsule itself stays as it is. Around the glass, in window coordinates, sits the overlay the hold
 * tray and the flying photo draw in; while the surface is up, the photo flies in the surface's
 * window instead, above it.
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
  const card = composer.card;
  const body = card.body;
  const surface = composer.attachments.surface;
  const capsule = useRef<ViewInstance>(null);

  const windowStyle = useAnimatedStyle(() => ({ top: -cardTop(card) }));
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
      <GlassSurface>
        <View style={frame.inside}>
          <AttachmentStrip />
          <View
            onLayout={(event) => body.set(event.nativeEvent.layout.height + CAPSULE.padding * 2)}
          >
            {composer.dictation.recording ? <DictationLine /> : null}
            <Field placeholder={placeholder} />
            <View style={frame.controls}>
              <AddButton />
              <View style={frame.options}>{options}</View>
              <TrailingAction />
            </View>
          </View>
        </View>
      </GlassSurface>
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
    <View style={frame.dictation} role="status">
      <html.span style={[textStyles.code, textTones.secondaryLabel, styles.elapsed]}>
        {formatElapsed(dictation.elapsed)}
      </html.span>
      <View style={frame.waveform} pointerEvents="none">
        {dictation.levels.map((level, index) => (
          <View
            key={index}
            style={[frame.waveBar, { height: waveHeight(level), backgroundColor: theme.link }]}
          />
        ))}
      </View>
    </View>
  );
}

function Field({ placeholder }: { placeholder: string }) {
  const theme = useTheme();
  const dark = useColorScheme() === "dark";
  const fontScale = useWindowDimensions().fontScale;
  const composer = useComposerContext();
  const field = composer.field;
  const dictating = composer.phase.kind === "dictating";
  const lineHeight = typeScale.body.lineHeight * fontScale;
  const input = useRef<TextInputInstance>(null);
  const placed = field.placedCaret;
  const typed = useRef(field.value);
  const [remeasure, setRemeasure] = useState(false);

  const clearPlacedCaret = useEffectEvent(() => field.onPlacedCaret());

  // oxlint-disable-next-line nyte-code/no-direct-effect -- places the TextInput caret and fixes its height before paint
  useLayoutEffect(() => {
    if (placed !== undefined && field.value === placed.draft) {
      input.current?.setSelection(placed.caret, placed.caret);
      clearPlacedCaret();
    }

    // WARNING: React Native sizes a value set from JS by the field's last typed text, so nudge minHeight to lay it out again.
    if (field.value !== typed.current) {
      typed.current = field.value;
      setRemeasure((current) => !current);
    }
  }, [placed, field.value]);

  return (
    <View style={frame.field}>
      <TextInput
        ref={input}
        style={[
          frame.input,
          {
            minHeight: lineHeight + (remeasure ? REMEASURE_NUDGE : 0),
            maxHeight: lineHeight * CAPSULE.maxLines,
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
    </View>
  );
}

const frame = StyleSheet.create({
  capsule: { flexGrow: 1, flexShrink: 1, flexBasis: 0 },
  window: { position: "absolute" },
  inside: { padding: CAPSULE.padding },
  strip: { overflow: "hidden" },
  thumbs: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: STRIP.gap,
    paddingTop: STRIP.inset - CAPSULE.padding,
    paddingStart: STRIP.inset - CAPSULE.padding,
    paddingEnd: STRIP.inset - CAPSULE.padding,
    paddingBottom: STRIP.bottom,
  },
  dictation: {
    flexDirection: "row",
    alignItems: "center",
    gap: CAPSULE.gap * 2,
    paddingStart: FIELD.inline,
    paddingTop: FIELD.textBlock - CAPSULE.padding,
  },
  waveform: {
    flexDirection: "row",
    alignItems: "center",
    gap: WAVE.gap,
    height: iconSizes.status,
    overflow: "hidden",
  },
  waveBar: { width: WAVE.bar, borderRadius: WAVE.bar / 2 },
  controls: { flexDirection: "row", alignItems: "center", gap: CAPSULE.gap },
  options: {
    flex: 1,
    minWidth: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    overflow: "hidden",
  },
  field: { paddingTop: FIELD.inline, paddingHorizontal: FIELD.inline },
  input: {
    minWidth: 0,
    fontSize: typeScale.body.fontSize,
    lineHeight: typeScale.body.lineHeight,
    padding: 0,
    textAlignVertical: "top",
    alignSelf: "stretch",
  },
});

const styles = css.create({
  elapsed: { fontVariant: "tabular-nums" },
});
