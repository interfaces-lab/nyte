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
import { opacities, radii, space, tokens } from "../ui/theme.ts";
import { PhotoViewer, measureFrame } from "./photo-viewer.tsx";
import type { ThumbnailFrames, ViewerPhoto } from "./photo-viewer.tsx";
import { REPLY_IMAGE, replyImageSize, replyImageTarget } from "./reply-image-source.ts";
import { fileName } from "./link-targets.ts";
import { ReplyImageRefusal, hostImageQueryKey, loadHostImage } from "./reply-images.ts";
import type { HostImage } from "./reply-images.ts";
import { ChatFolder } from "./reply-links.tsx";
import { Text } from "@nyte-ai/ui/text";

type Shown =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly reason: string; readonly retry?: () => void }
  | {
      readonly kind: "ready";
      readonly display: string;
      readonly full: string;
      readonly aspect: number | undefined;
    };

export interface ReplyImages {
  readonly renderers: MarkdownRenderers;
  readonly resolveSource: (
    image: MarkdownImageOccurrence,
  ) => Promise<MarkdownImageSource | undefined> | undefined;
  readonly press: (event: ImagePressEvent) => void;
  readonly viewer: ReactNode;
}

/** Opens inline and block images in the viewer using the transcript's cached images. */
export function useReplyImages(): ReplyImages {
  const { host } = useHost();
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
      queryFn: () => loadHostImage({ host, folder, path }),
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
      (image) =>
        open(
          {
            key: url,
            uri: image.full,
            preview: image.display,
            aspect: image.width / image.height,
            name: fileName(target.path),
            label,
          },
          null,
        ),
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
        hidden={standIn && viewing?.photo.key === block.id}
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

function ReplyImage({
  block,
  hidden,
  onOpen,
}: {
  block: MarkdownImageBlock;
  hidden: boolean;
  onOpen: (photo: ViewerPhoto, view: ViewInstance | null) => void;
}) {
  const { host } = useHost();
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
    queryFn: () => loadHostImage({ host, folder, path }),
  });

  const shown = ((): Shown => {
    switch (target.kind) {
      case "unsupported":
        return { kind: "failed", reason: "Its address isn\u2019t one the app can load." };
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
      {
        key: block.id,
        uri: shown.full,
        preview: shown.display,
        aspect: shown.aspect,
        name: fileName(path === "" ? block.url : path),
        label,
      },
      view.current,
    );
  };

  return (
    <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
      {width === 0 ? null : shown.kind === "failed" ? (
        <FailedImage label={label} reason={shown.reason} retry={shown.retry} />
      ) : shown.kind === "loading" || shown.aspect === undefined ? (
        <View
          accessible
          accessibilityRole="image"
          accessibilityLabel={`${label}, loading`}
          style={{ width: size.width, height: size.height }}
        >
          <html.div style={styles.waiting} />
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

function FailedImage({
  label,
  reason,
  retry,
}: {
  label: string;
  reason: string;
  retry: (() => void) | undefined;
}) {
  const card = (pressed: boolean) => (
    <html.div style={[styles.failed, pressed && styles.pressed]}>
      <Glyph name="photo" size="row" />
      <html.div style={styles.failedText}>
        <Text size="base" tone="secondary" tabular style={styles.line}>
          {label}
        </Text>
        <Text size="base" tone="secondary" tabular style={styles.line}>
          {retry === undefined ? reason : `${reason} Tap to try again.`}
        </Text>
      </html.div>
    </html.div>
  );

  if (retry === undefined) {
    return (
      <View accessible accessibilityRole="image" accessibilityLabel={`${label}. ${reason}`}>
        {card(false)}
      </View>
    );
  }

  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${reason}`}
      accessibilityHint="Tries to load it again"
      onPress={retry}
    >
      {({ pressed }) => card(pressed)}
    </Pressable>
  );
}

const frame = {
  probe: { position: "absolute", width: 1, height: 1, opacity: 0 },
} as const;

const styles = css.create({
  waiting: { flexGrow: 1, borderRadius: radii.code, backgroundColor: tokens.opaqueCard },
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
