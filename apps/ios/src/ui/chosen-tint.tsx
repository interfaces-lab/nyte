import { css, html } from "react-strict-dom";
import { tokens } from "./theme.ts";

const CHOSEN_TINT = 0.15;

export function ChosenTint() {
  return <html.div aria-hidden style={styles.tint} />;
}

const styles = css.create({
  tint: {
    position: "absolute",
    inset: 0,
    backgroundColor: tokens.accent,
    opacity: CHOSEN_TINT,
    pointerEvents: "none",
  },
});
