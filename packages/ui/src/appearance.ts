import { create, props } from "@stylexjs/stylex";
import type { CompiledStyles, StyleXArray } from "@stylexjs/stylex";
import { surfaceTint } from "./styles/roles.stylex.ts";

const scheme = create({
  light: { colorScheme: "light" },
  dark: { colorScheme: "dark" },
});

function toggle(styles: StyleXArray<CompiledStyles>, enabled: boolean): void {
  for (const name of (props(styles).className ?? "").split(" ")) {
    if (name !== "") document.documentElement.classList.toggle(name, enabled);
  }
}

export function applyDisplayMode(mode: "light" | "dark"): void {
  toggle(scheme.dark, mode === "dark");
  toggle(scheme.light, mode === "light");
  document.documentElement.dataset["displayMode"] = mode;
}

export function applyTint(): void {
  toggle(surfaceTint, true);
}
