import { useLayoutEffect, useRef } from "react";
import { StyleSheet, TextInput, View, useColorScheme, useWindowDimensions } from "react-native";
import type { TextInputInstance } from "react-native";
import Animated, { useAnimatedStyle, withTiming } from "react-native-reanimated";
import { html, css } from "react-strict-dom";
import { GlassSurface } from "../ui/glass.tsx";
import { useTheme, iconSizes, sizes, typeScale, textStyles, textTones } from "../ui/theme.ts";
import { AddButton } from "./add-button.tsx";
import { useComposerContext } from "./composer-context.ts";
import { CAPSULE, FIELD, STRIP } from "./composer-geometry.ts";
import { formatElapsed, waveHeight } from "./dictation.ts";
import { StagedThumb } from "./staged-thumb.tsx";
import { TrailingAction } from "./trailing-action.tsx";

const WAVE = { bar: 2, gap: 2 } as const;

/**
 * The composer's one glass capsule: staged photos on top, then the + inside the capsule, the
 * field and the trailing slot, which stay on the bottom line as the field grows.
 */
export function ComposerCapsule({ placeholder }: { placeholder: string }) {
  const composer = useComposerContext();
  const body = composer.card.body;

  return (
    <View style={frame.capsule}>
      <GlassSurface interactive>
        <View style={frame.inside}>
          <PhotoStrip />
          <View
            onLayout={(event) => body.set(event.nativeEvent.layout.height + CAPSULE.padding * 2)}
          >
            {composer.dictation.recording ? <DictationLine /> : null}
            <View style={frame.row}>
              <AddButton />
              <Field placeholder={placeholder} />
              <TrailingAction />
            </View>
          </View>
        </View>
      </GlassSurface>
    </View>
  );
}

function PhotoStrip() {
  const { attachments, card, phase } = useComposerContext();
  const reserved = phase.kind === "staging" && phase.reserved;
  const strip = card.strip;
  const height = useAnimatedStyle(() => ({ height: strip.get() }));
  const empty = attachments.photos.length === 0 && !reserved;

  return (
    <Animated.View style={[frame.strip, height]}>
      <View
        onLayout={(event) => strip.set(withTiming(event.nativeEvent.layout.height, STRIP.timing))}
        style={empty ? undefined : frame.thumbs}
      >
        {attachments.photos.map((photo, index) => (
          <StagedThumb
            key={photo.id}
            photo={photo}
            index={index}
            hidden={attachments.landing.hiddenId === photo.id}
            disabled={phase.kind === "submitting"}
            onMarkUp={() => attachments.markUp(photo.id)}
            onRemove={() => attachments.remove(photo.id)}
          />
        ))}
        {reserved ? <View style={frame.slot} /> : null}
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

  // oxlint-disable-next-line nyte-code/no-direct-effect -- places the TextInput caret before paint
  useLayoutEffect(() => {
    if (placed !== undefined && field.value === placed.draft) {
      input.current?.setSelection(placed.caret, placed.caret);
    }
  }, [placed, field.value]);

  return (
    <View style={frame.field}>
      <TextInput
        ref={input}
        style={[
          frame.input,
          {
            minHeight: lineHeight,
            maxHeight: lineHeight * CAPSULE.maxLines,
            color: dictating ? theme.link : theme.label,
          },
        ]}
        value={field.value}
        onChangeText={field.onChangeText}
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
  slot: { width: STRIP.thumb, height: STRIP.thumb },
  dictation: {
    flexDirection: "row",
    alignItems: "center",
    gap: CAPSULE.gap * 2,
    paddingStart: sizes.target + CAPSULE.gap,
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
  row: { flexDirection: "row", alignItems: "flex-end", gap: CAPSULE.gap },
  field: {
    flex: 1,
    minWidth: 0,
    minHeight: sizes.target,
    justifyContent: "center",
    paddingVertical: FIELD.textBlock,
  },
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
