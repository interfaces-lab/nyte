import { useId, useRef, useState } from "react";
import { Pressable, View } from "react-native";
import type { ViewInstance } from "react-native";
import { css, html } from "react-strict-dom";
import { useQueries } from "@tanstack/react-query";
import type { StoreFile } from "@nyte-ai/sdk/server";
import type { ToolFile, ToolMessage } from "@nyte-ai/sdk/view";
import { TailnetHttpError } from "../../modules/nyte-tailscale/src/tailnet-http.ts";
import { useHost } from "../computers/host-context.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Skeleton } from "../ui/skeleton.tsx";
import { opacities, radii, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { PhotoViewer, measureFrame } from "./photo-viewer.tsx";
import type { ThumbnailFrames, ViewerPhoto } from "./photo-viewer.tsx";
import { ImageRemoved, attachmentQueryKey, loadAttachment } from "./reply-images.ts";
import { attachmentFileUrl, quickLookServerFile } from "./server-files.ts";

/** A choice from the message's long-press sheet, offered to VoiceOver on each photo too. */
export interface PhotoChoice {
  readonly name: string;
  readonly label: string;
  readonly run: () => void;
}

type Kind = "message" | "tool";

const THUMB: Record<Kind, number> = { message: 180, tool: 96 };

const CORNER: Record<Kind, number> = { message: radii.bubble, tool: radii.code };

const NO_CHOICES: readonly PhotoChoice[] = [];

/**
 * The files a message carries, each as a square thumbnail, read from the server's
 * `/api/attachments`. Tapping an image opens the message's images full screen from that one;
 * tapping another file opens it in Quick Look; holding one opens the message's choices.
 */
export function MessagePhotos({
  chat,
  files,
  choices,
  onLongPress,
}: {
  chat: string;
  files: readonly StoreFile[];
  choices: readonly PhotoChoice[];
  onLongPress: () => void;
}) {
  return (
    <Thumbnails
      kind="message"
      chat={chat}
      files={files}
      choices={choices}
      onLongPress={onLongPress}
    />
  );
}

/** The images a settled tool call returned, which the model saw with its result. */
export function toolImages(message: ToolMessage): readonly ToolFile[] {
  const state = message.state;

  if (state.phase !== "settled" || state.outcome.kind !== "ok") return [];

  return state.outcome.content.flatMap((content) =>
    content.kind === "file" && content.mime.startsWith("image/") ? [content] : [],
  );
}

/** A tool's images as small thumbnails in a row, each opening full screen. */
export function ToolImages({ chat, images }: { chat: string; images: readonly StoreFile[] }) {
  if (images.length === 0) return null;

  return <Thumbnails kind="tool" chat={chat} files={images} choices={NO_CHOICES} />;
}

function Thumbnails({
  kind,
  chat,
  files,
  choices,
  onLongPress,
}: {
  kind: Kind;
  chat: string;
  files: readonly StoreFile[];
  choices: readonly PhotoChoice[];
  onLongPress?: () => void;
}) {
  const { host } = useHost();
  const owner = useId();
  const thumbs = useRef(new Map<number, ViewInstance>());
  const [viewing, setViewing] = useState<{ start: number; thumbnails: ThumbnailFrames }>();
  const [standIn, setStandIn] = useState<number>();
  const corner = CORNER[kind];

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
    onLongPress,
  };
  const box = kind === "message" ? styles.messageBox : styles.toolBox;

  return (
    <html.div style={kind === "message" ? styles.message : styles.tool}>
      {files.map((file, at) => {
        const load = loads[at];
        const order = images.indexOf(at);

        if (!shownAsPhoto(file)) {
          return (
            <Pressable
              key={at}
              accessibilityRole="button"
              accessibilityLabel={file.name}
              accessibilityHint="Opens it in Quick Look"
              onPress={() => preview(file)}
              {...actions}
            >
              {({ pressed }) => (
                <html.div style={[styles.tile, pressed && styles.pressed, box]}>
                  <Glyph name="doc" size="row" />
                  <html.span style={[textStyles.meta, textTones.secondaryLabel, styles.name]}>
                    {file.name}
                  </html.span>
                </html.div>
              )}
            </Pressable>
          );
        }

        if (load.error instanceof ImageRemoved) {
          return (
            <Pressable
              key={at}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`${file.name} was removed to save space`}
              {...actions}
            >
              <html.div style={[styles.tile, box]}>
                <html.span style={[textStyles.meta, textTones.secondaryLabel, styles.name]}>
                  Image removed to save space
                </html.span>
              </html.div>
            </Pressable>
          );
        }

        if (load.isError) {
          return (
            <Pressable
              key={at}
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
          );
        }

        if (load.data === undefined) {
          return (
            <View
              key={at}
              accessible
              accessibilityRole="image"
              accessibilityLabel={`${file.name}, loading`}
            >
              <Skeleton width={THUMB[kind]} height={THUMB[kind]} radius={corner} />
            </View>
          );
        }

        return (
          <Pressable
            key={at}
            ref={(view) => {
              if (view !== null) thumbs.current.set(at, view);

              return () => {
                thumbs.current.delete(at);
              };
            }}
            accessibilityRole="imagebutton"
            accessibilityLabel={
              images.length > 1 ? `Photo ${String(order + 1)} of ${String(images.length)}` : "Photo"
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
  tool: {
    display: "flex",
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.tight,
  },
  messageBox: { width: THUMB.message, height: THUMB.message, borderRadius: CORNER.message },
  toolBox: { width: THUMB.tool, height: THUMB.tool, borderRadius: CORNER.tool },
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
  name: { textAlign: "center", lineClamp: 3 },
  pressed: { opacity: opacities.pressed },
  standIn: { opacity: 0 },
});
