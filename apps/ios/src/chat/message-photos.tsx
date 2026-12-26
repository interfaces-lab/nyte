import { useId, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import type { ViewInstance } from "react-native";
import { css, html } from "react-strict-dom";
import { useQueries } from "@tanstack/react-query";
import type { StoreFile } from "@nyte-ai/sdk/server";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { useHost } from "../computers/host-context.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { opacities, radii, space, textStyles, tokens } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import type { MessageChoice } from "./chat-actions.ts";
import { MessageContextMenu } from "./message-context-menu.tsx";
import { PhotoViewer, measureFrame } from "./photo-viewer.tsx";
import type { ThumbnailFrames, ViewerPhoto } from "./photo-viewer.tsx";
import { ImageRemoved, attachmentQueryKey, loadAttachment } from "./reply-images.ts";
import { attachmentFileUrl, quickLookServerFile } from "./server-files.ts";
import { Text } from "@nyte-ai/ui/text";

const THUMB = 180;

const FILE_CHIP = { height: 52, tile: 36 } as const;

export function MessagePhotos({
  chat,
  files,
  choices,
}: {
  chat: string;
  files: readonly StoreFile[];
  choices: readonly MessageChoice[];
}) {
  const { host } = useHost();
  const owner = useId();
  const thumbs = useRef(new Map<number, ViewInstance>());
  const [viewing, setViewing] = useState<{ start: number; thumbnails: ThumbnailFrames }>();
  const [standIn, setStandIn] = useState<number>();
  const corner = radii.bubble;

  const loads = useQueries({
    queries: files.map((file) => ({
      queryKey: attachmentQueryKey(host.id, chat, file.path),
      enabled: shownAsPhoto(file),
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
      queryFn: () => loadAttachment({ host, chat, path: file.path, name: file.name }),
    })),
  });

  const images = files.flatMap((file, at) =>
    shownAsPhoto(file) && !loads[at].isError ? [at] : [],
  );
  const photos: ViewerPhoto[] = images.map((at) => ({
    key: `${String(at)}:${files[at]?.path ?? ""}`,
    uri: loads[at].data?.full,
    name: files[at]?.name,
    label: "Photo",
  }));

  const measure = () =>
    Promise.all(images.map((at) => measureFrame(thumbs.current.get(at), corner)));

  const open = (order: number) => {
    if (viewing !== undefined || photos[order]?.uri === undefined) return;
    void measure().then((thumbnails) => setViewing({ start: order, thumbnails }));
  };

  const preview = (file: StoreFile) =>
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
  const box = styles.box;

  return (
    <html.div style={styles.message}>
      {files.map((file, at) => {
        const load = loads[at];
        const order = images.indexOf(at);

        if (!shownAsPhoto(file)) {
          return (
            // oxlint-disable-next-line react/no-array-index-key -- a sent message's files never change, and the same file can be attached twice
            <MessageContextMenu key={at} choices={choices}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={file.name}
                accessibilityHint="Opens it in Quick Look"
                onPress={() => preview(file)}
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

        if (load.error instanceof ImageRemoved) {
          return (
            // oxlint-disable-next-line react/no-array-index-key -- a sent message's files never change, and the same file can be attached twice
            <MessageContextMenu key={at} choices={choices}>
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

        if (load.isError) {
          return (
            // oxlint-disable-next-line react/no-array-index-key -- a sent message's files never change, and the same file can be attached twice
            <MessageContextMenu key={at} choices={choices}>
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

        if (load.data === undefined) {
          return (
            <View
              // oxlint-disable-next-line react/no-array-index-key -- a sent message's files never change, and the same file can be attached twice
              key={at}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`${file.name}, loading`}
            >
              <html.div style={[styles.tile, styles.box]} />
            </View>
          );
        }

        return (
          // oxlint-disable-next-line react/no-array-index-key -- a sent message's files never change, and the same file can be attached twice
          <MessageContextMenu key={at} choices={choices}>
            <Pressable
              ref={(view) => {
                if (view !== null) thumbs.current.set(at, view);

                return () => {
                  thumbs.current.delete(at);
                };
              }}
              accessibilityRole="imagebutton"
              accessibilityLabel={
                images.length > 1
                  ? `Photo ${String(order + 1)} of ${String(images.length)}`
                  : "Photo"
              }
              accessibilityHint="Opens it full screen"
              onPress={() => open(order)}
              {...actions}
            >
              <html.img
                alt={file.name}
                src={load.data.display}
                style={[styles.photo, box, standIn === order && styles.standIn]}
              />
            </Pressable>
          </MessageContextMenu>
        );
      })}
      {viewing === undefined ? null : (
        <PhotoViewer
          photos={photos}
          start={viewing.start}
          thumbnails={viewing.thumbnails}
          measure={measure}
          onStandIn={setStandIn}
          onClosed={() => {
            setViewing(undefined);
            setStandIn(undefined);
          }}
        />
      )}
    </html.div>
  );
}

function shownAsPhoto(file: StoreFile): boolean {
  return file.mime.startsWith("image/");
}

const styles = css.create({
  message: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: space.tight,
  },
  box: { width: THUMB, height: THUMB, borderRadius: radii.bubble },
  photo: { objectFit: "cover" },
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
  standIn: { opacity: 0 },
});
