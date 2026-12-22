import { layer } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { shell } from "../theme/schema.stylex.ts";

export const layoutStyles = create({
  root: {
    position: "relative",
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    overflow: "clip",
    overflowClipMargin: shell.cardInset,
    containerType: "size",
    contain: "style",
  },
  host: {
    position: "absolute",
    display: "flex",
    flexDirection: "column",
    minWidth: 0,
    minHeight: 0,
    overflow: "clip",
    outlineStyle: "none",
    containerType: "inline-size",
  },
  hostHidden: {
    contentVisibility: "hidden",
    visibility: "hidden",
    pointerEvents: "none",
  },
  hostZoomed: { zIndex: 1 },
  hostLayer: { transform: "translateZ(0)" },
  drop: {
    position: "absolute",
    zIndex: layer.dragPreview,
    pointerEvents: "none",
  },
});
