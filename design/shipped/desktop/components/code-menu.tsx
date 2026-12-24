// Written by kit/boards.mjs from kit/scenes/code-menu.mjs.
import { CodeAppMenuFile as CodeAppMenuFileDrawn } from "../kit/out/scenes/code-app-menu-file.js";
import { CodeAppMenuNyte as CodeAppMenuNyteDrawn } from "../kit/out/scenes/code-app-menu-nyte.js";
import { CodeAppMenuEdit as CodeAppMenuEditDrawn } from "../kit/out/scenes/code-app-menu-edit.js";
import { CodeAppMenuView as CodeAppMenuViewDrawn } from "../kit/out/scenes/code-app-menu-view.js";
import { CodeAppMenuGo as CodeAppMenuGoDrawn } from "../kit/out/scenes/code-app-menu-go.js";
import { CodeAppMenuFileElsewhere as CodeAppMenuFileElsewhereDrawn } from "../kit/out/scenes/code-app-menu-file-elsewhere.js";

export function CodeAppMenuFile() {
  return <CodeAppMenuFileDrawn />;
}

export function CodeAppMenuNyte() {
  return <CodeAppMenuNyteDrawn />;
}

export function CodeAppMenuEdit() {
  return <CodeAppMenuEditDrawn />;
}

export function CodeAppMenuView() {
  return <CodeAppMenuViewDrawn />;
}

export function CodeAppMenuGo() {
  return <CodeAppMenuGoDrawn />;
}

export function CodeAppMenuFileElsewhere() {
  return <CodeAppMenuFileElsewhereDrawn />;
}
