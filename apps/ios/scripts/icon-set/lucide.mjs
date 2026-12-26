import { Bot, Command, File, Folder, Puzzle } from "lucide-react";
import { createElement } from "react";

const lucide = (icon) => () => createElement(icon, { strokeWidth: 1.5, "aria-hidden": true });

export const glyphs = {
  file: lucide(File),
  folder: lucide(Folder),
  command: lucide(Command),
  skill: lucide(Puzzle),
  claude: lucide(Bot),
  codex: lucide(Bot),
  agent: lucide(Bot),
};
