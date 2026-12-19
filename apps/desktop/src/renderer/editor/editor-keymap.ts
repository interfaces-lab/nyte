import type { EditorKeymap } from "@nyte-ai/ui/diffs/edit";

/**
 * The changes the editor makes to Pierre's keymap. On the Mac, ⌘[ and ⌘] are GoLand's Back and
 * Forward, which the Editor panel owns, so Pierre's indent less and indent more give them up.
 * Indenting stays on Tab and ⇧Tab, as in GoLand. Every other key keeps Pierre's VS Code binding,
 * apart from the commands in `editor-commands.ts`, which run before Pierre sees the key.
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
