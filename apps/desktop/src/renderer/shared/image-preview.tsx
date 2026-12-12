import { Icon } from "@nyte-ai/ui/icon";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { ImageViewer } from "../images/image-viewer.tsx";
import type { ImageMarkup } from "../images/image-viewer.tsx";
import { imageViewer } from "../theme/schema.stylex.ts";

const styles = create({
  frame: { position: "relative", display: "inline-flex", borderRadius: radius.control },
  box: {
    width: imageViewer.thumbnailSize,
    height: imageViewer.thumbnailSize,
    borderRadius: radius.control,
  },
  compact: { width: imageViewer.thumbnailCompactSize, height: imageViewer.thumbnailCompactSize },
  thumbnail: { display: "block", objectFit: "cover" },
  placeholder: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: role.fillTertiary,
    color: role.contentTertiary,
  },
  removed: { padding: space.s1, textAlign: "center" },
});

/** Why a thumbnail shows no image: still loading, failed to load, or no longer kept by the server. */
export type ImageMissing = "loading" | "failed" | "removed";

export function ImagePreview(input: {
  readonly src: string;
  readonly name: string;
  readonly compact?: boolean;
  readonly onError?: () => void;
  readonly markup?: ImageMarkup;
}): ReactElement {
  return (
    <ImageViewer src={input.src} name={input.name} markup={input.markup}>
      <span {...props(styles.frame, hairline.controlRing)}>
        <img
          src={input.src}
          alt={input.name}
          onError={input.onError}
          {...props(styles.box, styles.thumbnail, input.compact && styles.compact)}
        />
      </span>
    </ImageViewer>
  );
}

export function ImagePlaceholder(input: {
  readonly name: string;
  readonly missing: ImageMissing;
  readonly compact?: boolean;
}): ReactElement {
  const box = [styles.box, styles.placeholder, input.compact === true && styles.compact];

  if (input.missing === "removed") {
    return (
      <span {...props(styles.frame, hairline.controlRing)}>
        <span
          role="img"
          aria-label={`${input.name} was removed to save space`}
          title="Removed to save space"
          {...props(text.xs, ...box, styles.removed)}
        >
          Image removed
        </span>
      </span>
    );
  }

  const failed = input.missing === "failed";

  return (
    <span {...props(styles.frame, hairline.controlRing)}>
      <span
        role={failed ? "img" : undefined}
        aria-label={failed ? `${input.name} failed to load` : undefined}
        aria-hidden={failed ? undefined : true}
        {...props(...box)}
      >
        {failed && <Icon name="warning" size={input.compact === true ? "xs" : "md"} />}
      </span>
    </span>
  );
}
