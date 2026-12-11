import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Icon } from "@nyte-ai/ui/icon";
import { focus, srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";

const THUMBNAIL_SIZE = 80;
const THUMBNAIL_COMPACT_SIZE = 64;

const styles = create({
  trigger: {
    appearance: "none",
    position: "relative",
    display: "inline-flex",
    maxWidth: "100%",
    flexShrink: 0,
    padding: 0,
    borderStyle: "none",
    borderRadius: radius.control,
    backgroundColor: "transparent",
    boxShadow: "none",
    cursor: "zoom-in",
    verticalAlign: "middle",
  },
  frame: { position: "relative", display: "inline-flex", borderRadius: radius.control },
  box: {
    width: THUMBNAIL_SIZE,
    height: THUMBNAIL_SIZE,
    borderRadius: radius.control,
  },
  compact: { width: THUMBNAIL_COMPACT_SIZE, height: THUMBNAIL_COMPACT_SIZE },
  thumbnail: { display: "block", objectFit: "cover" },
  placeholder: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: role.fillTertiary,
    color: role.contentTertiary,
  },
  popup: {
    width: "min(960px, calc(100vw - 48px))",
    maxWidth: "calc(100vw - 48px)",
    maxHeight: "calc(100dvh - 48px)",
    padding: space.s2,
    gap: space.s2,
  },
  lightboxImage: {
    display: "block",
    maxWidth: "100%",
    maxHeight: "calc(100dvh - 140px)",
    marginInline: "auto",
    objectFit: "contain",
    borderRadius: radius.control,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    paddingInline: space.s1,
    color: role.contentSecondary,
  },
});

export interface ImagePreviewProps {
  readonly src: string;
  readonly name: string;
  readonly compact?: boolean;
}

export function ImagePreview({ src, name, compact }: ImagePreviewProps): ReactElement {
  const [open, setOpen] = useState(false);

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger
          render={
            <Dialog.Trigger
              aria-label={`Preview ${name}`}
              xstyle={[surfaceTheme.gray, styles.trigger, focus.ring]}
            >
              <span {...props(styles.frame, hairline.controlRing)}>
                <img
                  src={src}
                  alt={name}
                  {...props(styles.box, styles.thumbnail, compact && styles.compact)}
                />
              </span>
            </Dialog.Trigger>
          }
        />
        <TooltipContent>{name}</TooltipContent>
      </Tooltip>
      <Dialog.Popup xstyle={styles.popup}>
        <Dialog.Title {...props(srOnly)}>{name}</Dialog.Title>
        <img src={src} alt={name} draggable={false} {...props(styles.lightboxImage)} />
        <div {...props(text.sm, styles.footer)}>
          <span {...props(truncate)}>{name}</span>
          <Dialog.Close
            render={<Button size="sm" iconOnly aria-label="Close Image Preview" icon="x" />}
          />
        </div>
      </Dialog.Popup>
    </Dialog.Root>
  );
}

export interface ImagePlaceholderProps {
  readonly name: string;
  readonly failed: boolean;
  readonly compact?: boolean;
}

export function ImagePlaceholder({ name, failed, compact }: ImagePlaceholderProps): ReactElement {
  return (
    <span {...props(styles.frame, hairline.controlRing)}>
      <span
        role={failed ? "img" : undefined}
        aria-label={failed ? `${name} failed to load` : undefined}
        aria-hidden={failed ? undefined : true}
        {...props(styles.box, styles.placeholder, compact && styles.compact)}
      >
        {failed && <Icon name="warning" size={compact === true ? "xs" : "md"} />}
      </span>
    </span>
  );
}
