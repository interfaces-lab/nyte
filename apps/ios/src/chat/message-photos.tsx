import { useId, useRef, useState } from "react";
import { Image, Pressable, View } from "react-native";
import type { ViewInstance } from "react-native";
import Animated, { FadeInDown, ReduceMotion } from "react-native-reanimated";
import { css, html } from "react-strict-dom";
import { useQueries } from "@tanstack/react-query";
import type { OutboxFile } from "@nyte-ai/sdk/connect";
import type { StoreFile } from "@nyte-ai/sdk/server";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { useHost } from "../computers/host-context.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { useReadingColumn, useScreenInsets } from "../ui/layout.tsx";
import { opacities, radii, sizes, space, textStyles, tokens } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import type { MessageChoice } from "./chat-actions.ts";
import { MessageContextMenu } from "./message-context-menu.tsx";
import { attachmentGroups, photoLayout, shownAsPhoto } from "./message-photo-layout.ts";
import { PhotoViewer, measureFrame } from "./photo-viewer.tsx";
import type { ThumbnailFrames, ViewerPhoto } from "./photo-viewer.tsx";
import {
  ImageRemoved,
  attachmentQueryKey,
  cachedAttachment,
  loadAttachment,
} from "./reply-images.ts";
import { attachmentFileUrl, quickLookServerFile } from "./server-files.ts";
import { Text } from "@nyte-ai/ui/text";

const MAX_GRID_WIDTH = 320;

const FILE_CHIP = { height: 52, tile: 36 } as const;

const sentFromComposer = FadeInDown.duration(240).reduceMotion(ReduceMotion.System);

/** Shows each attachment in message order and keeps viewer positions stable as downloads finish. */
export function MessagePhotos({
  chat,
  files: received,
  outboxFiles,
  arriving,
  choices,
}: {
  chat: string;
  files: readonly StoreFile[];
  outboxFiles?: readonly OutboxFile[] | undefined;
  arriving?: true | undefined;
  choices: readonly MessageChoice[];
}) {
  const { host } = useHost();
  const owner = useId();
  const thumbs = useRef(new Map<number, ViewInstance>());
  const [viewing, setViewing] = useState<{
    start: number;
    thumbnails: ThumbnailFrames;
    indexes: readonly number[];
  }>();
  const [standIn, setStandIn] = useState<number>();
  const corner = radii.bubble;
  const { width, margin } = useReadingColumn();
  const { left, right } = useScreenInsets();
  const available =
    width -
    sizes.textColumn -
    space.turn -
    Math.max(0, left - margin) -
    Math.max(0, right - margin);
  const gridWidth = Math.min(MAX_GRID_WIDTH, available);
  const files = outboxFiles ?? received.map((file) => ({ kind: "uploaded" as const, file }));
  const [startedHere] = useState(outboxFiles !== undefined);
  const [measuredAspects, setMeasuredAspects] = useState<ReadonlyMap<number, number>>();
  const photoPreviews = startedHere
    ? files.map((entry) => {
        if (!shownAsPhoto(entry)) return undefined;
        if (entry.kind === "local") return entry.uri;
        return cachedAttachment(host.id, chat, entry.file) ?? undefined;
      })
    : [];

  const loads = useQueries({
    queries: received.map((file) => ({
      queryKey: attachmentQueryKey(host.id, chat, file.path),
      enabled: file.mime.startsWith("image/"),
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
      queryFn: () => loadAttachment({ host, chat, path: file.path, name: file.name }),
    })),
  });

  const aspectAt = (at: number) => {
    const image = loads[at]?.data;
    return image === undefined ? measuredAspects?.get(at) : image.width / image.height;
  };

  const photoIndexes =
    viewing?.indexes ??
    files.flatMap((file, at) => (shownAsPhoto(file) && !loads[at]?.isError ? [at] : []));
  const photos: ViewerPhoto[] = photoIndexes.map((at) => ({
    key: String(at),
    uri: loads[at]?.data?.full ?? photoPreviews[at],
    preview: loads[at]?.data?.display ?? photoPreviews[at],
    aspect: aspectAt(at),
    failed: loads[at]?.isError,
    name: files[at]?.kind === "local" ? files[at].name : files[at]?.file.name,
    label: "Photo",
  }));

  const measureThumbnailFrames = () =>
    Promise.all(photoIndexes.map((at) => measureFrame(thumbs.current.get(at), corner)));

  const openPhotoViewer = (order: number) => {
    if (viewing !== undefined || photos[order]?.uri === undefined) return;
    const fileIndex = photoIndexes[order];
    void measureFrame(thumbs.current.get(fileIndex), corner).then((frame) =>
      setViewing({
        start: order,
        indexes: photoIndexes,
        thumbnails: photoIndexes.map((at) => (at === fileIndex ? frame : undefined)),
      }),
    );
  };

  const previewFile = (file: StoreFile) =>
    void quickLookServerFile({
      url: attachmentFileUrl(host, chat, file.path),
      name: file.name,
      path: file.name,
      owner,
    }).catch((cause: unknown) => {
      haptic("error");
      toast.error(
        `Couldn't preview ${file.name}`,
        cause instanceof TailnetHttpError && cause.status === 404
          ? "It was removed to save space."
          : `It didn\u2019t load from ${host.name}.`,
      );
    });

  const actions = {
    accessibilityActions: choices.map(({ name, label }) => ({ name, label })),
    onAccessibilityAction: ({ nativeEvent }: { nativeEvent: { actionName: string } }) => {
      choices.find((choice) => choice.name === nativeEvent.actionName)?.run();
    },
  };

  const photoTile = (at: number, w: number, h: number, count: number) => {
    const entry = files[at];
    const file = entry.kind === "local" ? entry : entry.file;
    const load = loads[at];
    const order = photoIndexes.indexOf(at);
    const box = styles.box(w, h);
    if (load?.error instanceof ImageRemoved) {
      return (
        <MessageContextMenu choices={choices}>
          <Pressable
            accessible
            accessibilityRole="image"
            accessibilityLabel={`${file.name} was removed to save space`}
            {...actions}
          >
            <html.div style={[styles.tile, box]}>
              <Text size="base" tone="secondary" tabular style={styles.name}>
                Image removed to save space
              </Text>
            </html.div>
          </Pressable>
        </MessageContextMenu>
      );
    }

    if (load?.isError) {
      return (
        <MessageContextMenu choices={choices}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${file.name} didn\u2019t load`}
            accessibilityHint="Tries to load it again"
            onPress={() => void load.refetch()}
            {...actions}
          >
            {({ pressed }) => (
              <html.div style={[styles.tile, pressed && styles.pressed, box]}>
                <Glyph name="exclamationmark.triangle" size="row" />
              </html.div>
            )}
          </Pressable>
        </MessageContextMenu>
      );
    }

    const display = load?.data?.display ?? photoPreviews[at];
    if (display === undefined) {
      return (
        <View accessible accessibilityRole="image" accessibilityLabel={`${file.name}, loading`}>
          <html.div style={[styles.tile, box]} />
        </View>
      );
    }

    return (
      <MessageContextMenu choices={choices}>
        <Pressable
          ref={(view) => {
            if (view !== null) thumbs.current.set(at, view);

            return () => {
              thumbs.current.delete(at);
            };
          }}
          accessibilityRole="imagebutton"
          accessibilityLabel={
            photoIndexes.length > 1
              ? `Photo ${String(order + 1)} of ${String(photoIndexes.length)}`
              : "Photo"
          }
          accessibilityHint="Opens it full screen"
          onPress={() => openPhotoViewer(order)}
          style={{
            minWidth: sizes.target,
            minHeight: sizes.target,
            justifyContent: "center",
            alignItems: "center",
          }}
          {...actions}
        >
          <Image
            accessibilityLabel={file.name}
            source={{ uri: display }}
            resizeMode="cover"
            style={{
              width: w,
              height: h,
              borderRadius: corner,
              opacity: standIn === order ? 0 : 1,
            }}
            onLoad={
              count === 1 && load?.data === undefined && !measuredAspects?.has(at)
                ? ({ nativeEvent: { source } }) => {
                    if (source.width > 0 && source.height > 0) {
                      setMeasuredAspects((saved) =>
                        new Map(saved).set(at, source.width / source.height),
                      );
                    }
                  }
                : undefined
            }
          />
        </Pressable>
      </MessageContextMenu>
    );
  };

  return (
    <Animated.View
      entering={arriving ? sentFromComposer : undefined}
      style={{ alignItems: "flex-end", gap: space.tight }}
    >
      {attachmentGroups(files).map((group) => {
        const at = group.start;
        if (group.kind === "file") {
          const entry = files[at];
          const file = entry.kind === "local" ? entry : entry.file;
          const onPress =
            entry.kind === "uploaded" && outboxFiles === undefined
              ? () => previewFile(entry.file)
              : undefined;
          return (
            <MessageContextMenu key={at} choices={choices}>
              <Pressable
                accessibilityRole={onPress === undefined ? "text" : "button"}
                accessibilityLabel={file.name}
                accessibilityHint={onPress === undefined ? undefined : "Opens it in Quick Look"}
                onPress={onPress}
                {...actions}
              >
                {({ pressed }) => (
                  <html.div style={[styles.chip, pressed && styles.pressed]}>
                    <html.div style={styles.chipTile}>
                      <Glyph name="doc" size="row" />
                    </html.div>
                    <html.span style={[textStyles.cardButton, styles.chipName]}>
                      {file.name}
                    </html.span>
                  </html.div>
                )}
              </Pressable>
            </MessageContextMenu>
          );
        }
        const layout = photoLayout(group.count, gridWidth, space.tight, aspectAt(at));
        return (
          <View
            key={at}
            style={{
              width: Math.max(sizes.target, layout.width),
              height: Math.max(sizes.target, layout.height),
            }}
          >
            {layout.tiles.map((tile, index) => (
              <View
                // oxlint-disable-next-line react/no-array-index-key -- a sent message keeps its file order and may repeat the same file
                key={at + index}
                style={{
                  position: "absolute",
                  left: tile.x,
                  top: tile.y,
                  width: Math.max(sizes.target, tile.width),
                  height: Math.max(sizes.target, tile.height),
                }}
              >
                {photoTile(at + index, tile.width, tile.height, group.count)}
              </View>
            ))}
          </View>
        );
      })}
      {viewing === undefined ? null : (
        <PhotoViewer
          photos={photos}
          start={viewing.start}
          thumbnails={viewing.thumbnails}
          measure={measureThumbnailFrames}
          onStandIn={setStandIn}
          onClosed={() => {
            setViewing(undefined);
            setStandIn(undefined);
          }}
        />
      )}
    </Animated.View>
  );
}

const styles = css.create({
  box: (width: number, height: number) => ({ width, height, borderRadius: radii.bubble }),
  tile: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    justifyContent: "center",
    gap: space.tight,
    padding: space.slot,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
    overflow: "hidden",
  },
  chip: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: FILE_CHIP.height,
    paddingInlineStart: space.control,
    paddingInlineEnd: space.gutter,
    borderRadius: radii.card,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  chipTile: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    width: FILE_CHIP.tile,
    height: FILE_CHIP.tile,
    borderRadius: radii.tile,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
  },
  chipName: { flexShrink: 1, minWidth: 0, lineClamp: 1, textAlign: "start" },
  name: { textAlign: "center", lineClamp: 3 },
  pressed: { opacity: opacities.pressed },
});
