import { create, props } from "@stylexjs/stylex";

export function createTerminalHost(): HTMLElement {
  const host = document.createElement("div");

  host.className = props(styles.host).className ?? "";

  return host;
}

const styles = create({
  host: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
});
