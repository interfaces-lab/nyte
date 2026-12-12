import { Button } from "@nyte-ai/ui/button";
import { Morph } from "@nyte-ai/ui/morph";
import { floatingSurfaceStyles } from "@nyte-ai/ui/styles/floating-surface.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { focus, srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { ReactElement } from "react";
import { imageViewerStyles } from "./image-viewer.stylex.ts";

const compact = "@media (max-width: 640px)";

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
  name: {
    flex: 1,
    minWidth: 0,
    paddingInline: space.s1,
    color: role.contentSecondary,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    flexWrap: { default: "nowrap", [compact]: "wrap" },
    alignContent: "center",
    columnGap: space.s2,
    rowGap: { default: space.s2, [compact]: 0 },
    paddingInline: space.s1,
  },
  error: { color: role.contentSecondary },
});

/**
 * A thumbnail that opens its image large over the window, the old app's image viewer without its
 * markup, which the new app doesn't have yet.
 */
export function ImageViewer(input: {
  readonly src: string;
  readonly name: string;
  readonly children: ReactElement;
}): ReactElement {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState(false);

  return (
    <Morph.Root
      open={open}
      modal="trap-focus"
      triggerId={id}
      onOpenChange={(next) => {
        if (next) setError(false);
        setOpen(next);
      }}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Morph.Trigger
              id={id}
              aria-label={`Preview ${input.name}`}
              xstyle={[surfaceTheme.gray, styles.trigger, focus.ring]}
            >
              {input.children}
            </Morph.Trigger>
          }
        />
        <TooltipContent>{input.name}</TooltipContent>
      </Tooltip>
      <Morph.Portal>
        <Morph.Backdrop />
        <Morph.Popup xstyle={[imageViewerStyles.popup, imageViewerStyles.preview]}>
          <div
            aria-hidden="true"
            {...props(
              imageViewerStyles.surface,
              floatingSurfaceStyles.material,
              floatingSurfaceStyles.modalPopup,
              hairline.ringAfter,
            )}
          />
          <div
            data-image-frame=""
            {...props(imageViewerStyles.frame, imageViewerStyles.previewFrame, hairline.ringAfter)}
          >
            <img
              src={input.src}
              alt={input.name}
              draggable={false}
              {...props(imageViewerStyles.image)}
              onError={() => setError(true)}
            />
            <Morph.Title xstyle={srOnly}>{input.name}</Morph.Title>
            <div
              role="toolbar"
              aria-label="Image Preview"
              {...props(imageViewerStyles.footer, styles.footer)}
            >
              <span {...props(text.sm, truncate, styles.name, error && styles.error)}>
                {error ? `${input.name} could not be loaded.` : input.name}
              </span>
              <Morph.Close
                render={<Button size="lg" iconOnly aria-label="Close Image Preview" icon="x" />}
              />
            </div>
          </div>
        </Morph.Popup>
      </Morph.Portal>
    </Morph.Root>
  );
}
