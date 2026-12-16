import type { EditorKeymap } from "@nyte-ai/ui/diffs/edit";

/**
 * Pierre's keys the editor turns off: on the Mac, ⌘[ / ⌘] are GoLand's Back and Forward, which the Editor panel
 * owns, so Pierre's indent less/more leave them; indenting stays on Tab / ⇧Tab, as in GoLand. Every other key keeps
 * Pierre's VS Code binding, apart from the commands `editor-commands.ts` runs before Pierre sees the key.
 */
export const EDITOR_KEYMAP: EditorKeymap = [
  {
    platform: "mac",
    bindings: {
      "cmd+[": "none",
      "cmd+]": "none",
    },
  },
];
