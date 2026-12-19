import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import day from "../../../resources/icon-day.png";
import night from "../../../resources/icon.png";
import { useAppearance } from "../theme/appearance-store.ts";

const PLATE_SHARE_OF_CANVAS = 0.805;

const styles = create({
  box: {
    position: "relative",
    display: "inline-block",
    flexShrink: 0,
    width: space.s8,
    height: space.s8,
    overflow: "clip",
  },
  image: {
    position: "absolute",
    insetBlockStart: "50%",
    left: "50%",
    translate: "-50% -50%",
    width: `${String(100 / PLATE_SHARE_OF_CANVAS)}%`,
    height: `${String(100 / PLATE_SHARE_OF_CANVAS)}%`,
    maxWidth: "none",
    pointerEvents: "none",
    userSelect: "none",
  },
});

/**
 * The Nyte app icon, for what stands for the app or its server: the night icon in dark mode and
 * the day icon in light, as the Dock shows it.
 */
export function NyteAppIcon(): ReactElement {
  const { dark } = useAppearance();

  return (
    <span aria-hidden="true" {...props(styles.box)}>
      <img alt="" src={dark ? night : day} draggable={false} {...props(styles.image)} />
    </span>
  );
}
