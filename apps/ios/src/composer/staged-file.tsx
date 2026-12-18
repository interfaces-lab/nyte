import { Image, Pressable, StyleSheet, View } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { formatBytes } from "../media/attachment-limits.ts";
import { fileSymbol } from "../media/staged-files.ts";
import { formatDuration, needsVideoExport, spokenDuration } from "../media/videos.ts";
import { Glyph } from "../ui/glyph.tsx";
import { Loader } from "../ui/loader.tsx";
import { useTheme, sizes, space, radii, iconSizes, textStyles } from "../ui/theme.ts";
import type { StripFile } from "./attachment-selection.ts";
import { STRIP } from "./composer-geometry.ts";
import { Text } from "@nyte-ai/ui/text";

const REMOVE = { size: 22, ring: 2, offset: -6, mark: 9 } as const;

const REMOVE_SLOP = (sizes.target - REMOVE.size) / 2;

const CHIP_WIDTH = STRIP.thumb * 3 + STRIP.gap * 2;

const POSTER = STRIP.thumb - space.control * 2;

const PREPARING_OPACITY = 0.55;

/**
 * A staged file that isn't a photo, beside the strip's thumbnails and as tall as one: what it
 * holds, its name and its size, with the same remove button. A video leads with its poster frame
 * and adds how long it runs. A video still exporting shows its progress, and removing it cancels
 * the export. VoiceOver reads the chip as one element with a Remove action.
 */
export function StagedFileChip({
  file,
  disabled,
  onRemove,
}: {
  file: StripFile;
  disabled: boolean;
  onRemove: () => void;
}) {
  const theme = useTheme();
  const about = describe(file);

  return (
    <View style={[frame.chip, { backgroundColor: theme.translucentCard }]}>
      <View
        accessible
        accessibilityLabel={about.label}
        accessibilityValue={
          file.kind === "export"
            ? { min: 0, max: 100, now: Math.round(file.progress * 100) }
            : undefined
        }
        accessibilityActions={disabled ? undefined : [{ name: "remove", label: "Remove" }]}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "remove") onRemove();
        }}
        style={frame.about}
      >
        <Leading file={file} />
        <View style={frame.text}>
          <html.div style={styles.text}>
            <html.span style={[textStyles.cardButton, styles.name]}>{file.name}</html.span>
            <Text size="base" tone="secondary" tabular style={styles.meta}>
              {about.meta}
            </Text>
          </html.div>
        </View>
      </View>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Remove ${file.name}`}
        disabled={disabled}
        hitSlop={REMOVE_SLOP}
        onPress={onRemove}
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
  );
}

function Leading({ file }: { file: StripFile }) {
  const theme = useTheme();
  const poster = file.poster;

  if (file.kind === "file" && poster === undefined) {
    return <Glyph name={fileSymbol(file.mime)} size="row" tone="secondaryLabel" />;
  }

  return (
    <View style={frame.poster}>
      {poster === undefined ? (
        <Glyph name="film" size="row" tone="secondaryLabel" />
      ) : (
        <Image source={{ uri: poster }} resizeMode="cover" style={frame.posterImage} />
      )}
      {file.kind === "export" ? (
        <View
          pointerEvents="none"
          style={[frame.preparing, { backgroundColor: theme.mediaControl }]}
        >
          <Loader size={iconSizes.status} color={theme.inkOnSolid} />
        </View>
      ) : null}
    </View>
  );
}

function describe(file: StripFile): { label: string; meta: string } {
  if (file.kind === "export") {
    const percent = `${String(Math.round(file.progress * 100))}%`;

    return { label: `${file.name}, preparing`, meta: `Preparing · ${percent}` };
  }

  const size = formatBytes(file.size);

  if (!needsVideoExport(file.mime)) {
    return { label: `Attached file ${file.name}, ${size}`, meta: size };
  }

  if (file.seconds === undefined) {
    return { label: `Attached video ${file.name}, ${size}`, meta: size };
  }

  return {
    label: `Attached video ${file.name}, ${spokenDuration(file.seconds)}, ${size}`,
    meta: `${formatDuration(file.seconds)} · ${size}`,
  };
}

const frame = StyleSheet.create({
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    height: STRIP.thumb,
    maxWidth: CHIP_WIDTH,
    paddingStart: space.slot,
    paddingEnd: space.gutter,
    borderRadius: STRIP.radius,
    borderCurve: "continuous",
  },
  about: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    flexShrink: 1,
    minWidth: 0,
  },
  text: { flexShrink: 1, minWidth: 0 },
  poster: {
    width: POSTER,
    height: POSTER,
    marginStart: space.control - space.slot,
    borderRadius: space.control,
    borderCurve: "continuous",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  posterImage: { ...StyleSheet.absoluteFill },
  preparing: {
    ...StyleSheet.absoluteFill,
    opacity: PREPARING_OPACITY,
    alignItems: "center",
    justifyContent: "center",
  },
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
  text: { display: "flex", flexDirection: "column" },
  name: { lineClamp: 1, textAlign: "start" },
  meta: { fontVariant: "tabular-nums" },
});
