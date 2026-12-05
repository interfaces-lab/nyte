import { useRef, useState } from "react";
import { Pressable } from "react-native";
import type { ViewInstance } from "react-native";
import { css, html } from "react-strict-dom";
import { useQueries } from "@tanstack/react-query";
import type { BlobId, UserContent } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { useHost } from "../computers/host-context.tsx";
import { radii, space } from "../ui/theme.ts";
import { PhotoViewer, measureFrame } from "./photo-viewer.tsx";
import type { ThumbnailFrames, ViewerPhoto } from "./photo-viewer.tsx";
import { transcript } from "./transcript-sizes.ts";

type FilePart = Extract<Exclude<UserContent, string>[number], { kind: "file" }>;

/** A choice from the message's long-press sheet, offered to VoiceOver on each photo too. */
export interface PhotoChoice {
  readonly name: string;
  readonly label: string;
  readonly run: () => void;
}

/**
 * The files a message carries, each as a square thumbnail of its whole blob. Tapping an image opens
 * the message's images full screen from that one; holding one opens the message's choices.
 */
export function MessagePhotos({
  files,
  choices,
  onLongPress,
}: {
  files: readonly FilePart[];
  choices: readonly PhotoChoice[];
  onLongPress: () => void;
}) {
  const client = useHost().client;
  const thumbs = useRef(new Map<number, ViewInstance>());
  const [viewing, setViewing] = useState<{ start: number; thumbnails: ThumbnailFrames }>();
  const [standIn, setStandIn] = useState<number>();

  const blobs = useQueries({
    queries: files.map((file) => ({
      queryKey: ["blob", file.blob],
      staleTime: Number.POSITIVE_INFINITY,
      queryFn: () => blobUri(client, file.blob, file.mime),
    })),
  });

  const images = files.flatMap((file, at) => (file.mime.startsWith("image/") ? [at] : []));
  const photos: ViewerPhoto[] = images.map((at) => ({
    key: `${String(at)}:${files[at]?.blob ?? ""}`,
    uri: blobs[at]?.data,
    name: files[at]?.name,
    label: "Photo",
  }));

  const measure = () =>
    Promise.all(images.map((at) => measureFrame(thumbs.current.get(at), radii.bubble)));

  const open = (order: number) => {
    if (viewing !== undefined || photos[order]?.uri === undefined) return;
    void measure().then((thumbnails) => setViewing({ start: order, thumbnails }));
  };

  return (
    <html.div style={styles.photos}>
      {files.map((file, at) => {
        const order = images.indexOf(at);
        const uri = blobs[at]?.data;

        if (order === -1) {
          return <html.img key={at} alt="Message attachment" src={uri} style={styles.photo} />;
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
            accessibilityActions={choices.map(({ name, label }) => ({ name, label }))}
            onAccessibilityAction={({ nativeEvent }) => {
              choices.find((choice) => choice.name === nativeEvent.actionName)?.run();
            }}
            onPress={() => open(order)}
            onLongPress={onLongPress}
          >
            <html.img
              alt={file.name}
              src={uri}
              style={[styles.photo, standIn === order && styles.standIn]}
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

async function blobUri(client: HostClient, blob: BlobId, mime: string): Promise<string> {
  const reader = await client.blob(blob);
  let binary = "";

  try {
    for await (const chunk of reader.chunks()) {
      for (const byte of chunk) binary += String.fromCharCode(byte);
    }
  } finally {
    await reader.close();
  }

  return `data:${mime};base64,${btoa(binary)}`;
}

const styles = css.create({
  photos: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-end",
    gap: space.tight,
  },
  photo: {
    width: transcript.photo,
    height: transcript.photo,
    borderRadius: radii.bubble,
    objectFit: "cover",
  },
  standIn: { opacity: 0 },
});
