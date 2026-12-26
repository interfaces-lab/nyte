import { dirname, resolve, sep } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const ROOT = `${sep}renderer${sep}`;

const ORDER = [
  "lib",
  "theme",
  "chrome",
  "update",
  "models",
  "layout",
  "shared",
  "images",
  "workbench",
  "hosts",
  "terminal",
  "canvas",
  "composer",
  "account",
  "chat",
  "browser",
  "editing",
  "language",
  "editor",
  "side-chat",
  "screens",
  "settings",
  "onboarding",
  "sidebar",
  "customize",
  "shell",
  "code",
];

function findFolder(path: string): string | undefined {
  const [, inside = ""] = path.split(ROOT);

  return inside.includes(sep) ? inside.split(sep)[0] : undefined;
}

export const folderOrderRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Desktop renderer folders import only folders before them in a fixed order.",
    },
    messages: {
      wrongWay:
        "{{folder}}/ comes before {{target}}/, so it can't import from it. Move what both need into {{folder}}/ or a folder before it, or pass it in from a folder after both. The order is ORDER in scripts/oxlint/code/rules/folder-order.ts.",
      unplaced:
        "{{folder}}/ has no place in the folder order. Add it to ORDER in scripts/oxlint/code/rules/folder-order.ts.",
    },
  },
  createOnce(context) {
    const inspectSource = (source: ESTree.Node | null | undefined) => {
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      if (!source.value.startsWith(".")) return;
      const folder = findFolder(context.filename);
      const target = findFolder(resolve(dirname(context.filename), source.value));

      if (folder === undefined || target === undefined || folder === target) return;
      const from = ORDER.indexOf(folder);
      const to = ORDER.indexOf(target);

      if (from < 0 || to < 0) {
        context.report({
          node: source,
          messageId: "unplaced",
          data: { folder: from < 0 ? folder : target },
        });
      } else if (from < to) {
        context.report({ node: source, messageId: "wrongWay", data: { folder, target } });
      }
    };

    return {
      ImportDeclaration(node) {
        inspectSource(node.source);
      },
      ExportAllDeclaration(node) {
        inspectSource(node.source);
      },
      ExportNamedDeclaration(node) {
        inspectSource(node.source);
      },
      ImportExpression(node) {
        inspectSource(node.source);
      },
    };
  },
});
