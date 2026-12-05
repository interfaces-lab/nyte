import { use, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Image, Pressable, View } from "react-native";
import type { ViewInstance } from "react-native";
import type {
  ImagePressEvent,
  MarkdownImageBlock,
  MarkdownImageOccurrence,
  MarkdownImageSource,
  MarkdownRenderers,
} from "react-native-enriched-markdown";
import { css, html } from "react-strict-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useHost } from "../computers/host-context.tsx";
import { Glyph } from "../ui/glyph.tsx";
import { Skeleton } from "../ui/skeleton.tsx";
import { opacities, radii, space, textStyles, textTones, tokens } from "../ui/theme.ts";
import { PhotoViewer, measureFrame } from "./photo-viewer.tsx";
import type { ThumbnailFrames, ViewerPhoto } from "./photo-viewer.tsx";
import { REPLY_IMAGE, replyImageSize, replyImageTarget } from "./reply-image-source.ts";
import { ReplyImageRefusal, hostImageQueryKey, loadHostImage } from "./reply-images.ts";
import type { HostImage } from "./reply-images.ts";
import { ChatFolder, fileName } from "./reply-links.tsx";

type Shown =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reason: string; readonly retry: () => void }
  | {
      readonly kind: "ready";
      readonly display: string;
      readonly full: string;
      readonly aspect: number | undefined;
    };

/** What a Markdown block needs to draw its images: from the chat's folder, the web, or inline data. */
export interface ReplyImages {
  /** Draws an image on a line of its own as a `ReplyImage`. */
  readonly renderers: MarkdownRenderers;
  /** Points an image inside text, a list or a table at its cached copy when it names a file. */
  readonly resolveSource: (
    image: MarkdownImageOccurrence,
  ) => Promise<MarkdownImageSource | undefined> | undefined;
  /** Opens an image inside text full screen. */
  readonly press: (event: ImagePressEvent) => void;
  /** The full-screen viewer while one is open. */
  readonly viewer: ReactNode;
}

/**
 * The images of one Markdown block. One on a line of its own is a `ReplyImage`, which expands from
 * where it sits; one inside text keeps the renderer's drawing, loads from the same cache, and
 * fades into the viewer.
 */
export function useReplyImages(): ReplyImages {
  const { client, host } = useHost();
  const folder = use(ChatFolder);
  const queries = useQueryClient();
  const [viewing, setViewing] = useState<{
    photo: ViewerPhoto;
    thumbnails: ThumbnailFrames;
    view: ViewInstance | null;
  }>();
  const [standIn, setStandIn] = useState(false);

  const hostImage = (path: string) =>
    queries.fetchQuery<HostImage>({
      queryKey: hostImageQueryKey(host.id, folder, path),
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
      queryFn: () => loadHostImage({ client, host: host.id, folder, path }),
    });

  const open = (photo: ViewerPhoto, view: ViewInstance | null) => {
    if (viewing !== undefined) return;
    void measureFrame(view, radii.code).then((frame) =>
      setViewing({ photo, thumbnails: [frame], view }),
    );
  };

  const press = ({ url, altText }: ImagePressEvent) => {
    const target = replyImageTarget(url);
    const label = altText === "" ? "Image" : altText;

    if (target.kind === "unsupported") return;

    if (target.kind === "web") {
      open({ key: url, uri: url, name: fileName(url.split(/[?#]/u)[0] ?? url), label }, null);

      return;
    }

    void hostImage(target.path).then(
      (image) => open({ key: url, uri: image.full, name: fileName(target.path), label }, null),
      () => undefined,
    );
  };

  const resolveSource = (image: MarkdownImageOccurrence) => {
    const target = replyImageTarget(image.url);

    if (target.kind !== "file") return undefined;

    return hostImage(target.path).then(
      (loaded) => ({ uri: loaded.display }),
      () => undefined,
    );
  };

  const renderers: MarkdownRenderers = {
    image: (block) => (
      <ReplyImage
        key={block.id}
        block={block}
        hidden={standIn && viewing?.photo.key === block.url}
        onOpen={open}
      />
    ),
  };

  const viewer =
    viewing === undefined ? null : (
      <PhotoViewer
        photos={[viewing.photo]}
        start={0}
        thumbnails={viewing.thumbnails}
        measure={() => measureFrame(viewing.view, radii.code).then((frame) => [frame])}
        onStandIn={(index) => setStandIn(index !== undefined)}
        onClosed={() => {
          setViewing(undefined);
          setStandIn(false);
        }}
      />
    );

  return { renderers, resolveSource, press, viewer };
}

/**
 * An image a reply shows on a line of its own, fitted to the column and no taller than
 * `REPLY_IMAGE.maxHeight`. A path is read from the chat's folder on the host, like a file link; a
 * web address loads as it is. While it loads a placeholder holds its place; when it can't show,
 * the placeholder says why and a tap tries again. A tap on the image opens it full screen.
 */
export function ReplyImage({
  block,
  hidden,
  onOpen,
}: {
  block: MarkdownImageBlock;
  /** The full-screen viewer stands in for it. */
  hidden: boolean;
  onOpen: (photo: ViewerPhoto, view: ViewInstance | null) => void;
}) {
  const { client, host } = useHost();
  const folder = use(ChatFolder);
  const view = useRef<ViewInstance>(null);
  const [width, setWidth] = useState(0);
  const [webAspect, setWebAspect] = useState<number>();
  const [webFailed, setWebFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const target = replyImageTarget(block.url);
  const path = target.kind === "file" ? target.path : "";
  const label = block.altText === "" ? "Image" : block.altText;

  const hosted = useQuery({
    queryKey: hostImageQueryKey(host.id, folder, path),
    enabled: target.kind === "file",
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: () => loadHostImage({ client, host: host.id, folder, path }),
  });

  const shown = ((): Shown => {
    switch (target.kind) {
      case "unsupported":
        return {
          kind: "failed",
          reason: "Its address isn\u2019t one the app can load.",
          retry: () => undefined,
        };
      case "web":
        return webFailed
          ? {
              kind: "failed",
              reason: "It didn\u2019t load.",
              retry: () => {
                setWebFailed(false);
                setAttempt((count) => count + 1);
              },
            }
          : { kind: "ready", display: target.uri, full: target.uri, aspect: webAspect };
      case "file": {
        if (hosted.data !== undefined) {
          return {
            kind: "ready",
            display: hosted.data.display,
            full: hosted.data.full,
            aspect: hosted.data.width / hosted.data.height,
          };
        }

        if (hosted.error === null) return { kind: "loading" };

        return {
          kind: "failed",
          reason:
            hosted.error instanceof ReplyImageRefusal
              ? hosted.error.message
              : `Couldn\u2019t load it from ${host.name}.`,
          retry: () => void hosted.refetch(),
        };
      }
      default: {
        const exhaustive: never = target;

        return exhaustive;
      }
    }
  })();

  const size =
    shown.kind === "ready" && shown.aspect !== undefined
      ? replyImageSize(shown.aspect, width)
      : replyImageSize(REPLY_IMAGE.placeholderAspect, width);

  const open = () => {
    if (shown.kind !== "ready") return;
    onOpen(
      { key: block.url, uri: shown.full, name: fileName(path === "" ? block.url : path), label },
      view.current,
    );
  };

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width === 0 ? null : shown.kind === "failed" ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${label}. ${shown.reason}`}
          accessibilityHint="Tries to load it again"
          onPress={shown.retry}
        >
          {({ pressed }) => (
            <html.div style={[styles.failed, pressed && styles.pressed]}>
              <Glyph name="photo" size="row" />
              <html.div style={styles.failedText}>
                <html.span style={[textStyles.meta, styles.line]}>{label}</html.span>
                <html.span style={[textStyles.meta, textTones.secondaryLabel, styles.line]}>
                  {`${shown.reason} Tap to try again.`}
                </html.span>
              </html.div>
            </html.div>
          )}
        </Pressable>
      ) : shown.kind === "loading" || shown.aspect === undefined ? (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${label}, loading`}
          style={{ width: size.width, height: size.height }}
        >
          <Skeleton width={size.width} height={size.height} radius={radii.code} />
          {shown.kind === "ready" ? (
            <Image
              key={attempt}
              source={{ uri: shown.display }}
              style={frame.probe}
              onLoad={(event) => {
                const { width: pixels, height } = event.nativeEvent.source;

                if (pixels > 0 && height > 0) setWebAspect(pixels / height);
              }}
              onError={() => setWebFailed(true)}
            />
          ) : null}
        </View>
      ) : (
        <Pressable
          ref={view}
          accessibilityRole="imagebutton"
          accessibilityLabel={label}
          accessibilityHint="Opens it full screen"
          onPress={open}
          style={{ width: size.width, height: size.height, opacity: hidden ? 0 : 1 }}
        >
          <Image
            key={attempt}
            source={{ uri: shown.display }}
            resizeMode="cover"
            style={{ width: size.width, height: size.height, borderRadius: radii.code }}
            onError={() => setWebFailed(true)}
          />
        </Pressable>
      )}
    </View>
  );
}

const frame = {
  probe: { position: "absolute", width: 1, height: 1, opacity: 0 },
} as const;

const styles = css.create({
  failed: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    paddingBlock: space.slot,
    paddingInline: space.slot,
    borderRadius: radii.code,
    borderCurve: "continuous",
    backgroundColor: tokens.opaqueCard,
  },
  pressed: { opacity: opacities.pressed },
  failedText: { display: "flex", flexDirection: "column", flexShrink: 1, minWidth: 0 },
  line: { textAlign: "start" },
});
