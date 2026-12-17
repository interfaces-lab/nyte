import { create, props } from "@stylexjs/stylex";

/**
 * The element a terminal draws in. Its window keeps one for each terminal and the pane showing the
 * terminal's tab takes it in, so a tab dragged to another pane brings its shell along.
 */
export function createTerminalHost(): HTMLElement {
  const host = document.createElement("div");

  host.className = props(styles.host).className ?? "";

  return host;
}

const styles = create({
  host: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
});
