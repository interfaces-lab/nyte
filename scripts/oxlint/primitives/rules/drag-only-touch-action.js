import { literal, readName, rule } from "../../shared/jsx.js";

const dragHandles = new Map([
  ["packages/ui/src/slider.tsx", new Set(["control"])],
  ["packages/ui/src/table.tsx", new Set(["resizer"])],
  ["apps/app/src/sidebar/sidebar.tsx", new Set(["handle"])],
  ["apps/desktop/src/renderer/shell/layout.stylex.ts", new Set(["resizeHandle"])],
  ["apps/desktop/src/renderer/workbench/workbench.stylex.ts", new Set(["sash"])],
  ["apps/app/src/images/markup-stage.tsx", new Set(["svg"])],
  ["apps/desktop/src/renderer/images/markup-stage.tsx", new Set(["svg"])],
  ["apps/app/src/panes/session-screen.stylex.ts", new Set(["sash"])],
  ["apps/app/src/workbench/workbench.stylex.ts", new Set(["sash"])],
  ["apps/app/src/shell/workbench-dock.tsx", new Set(["sash"])],
  ["packages/canvas/src/board/board.stylex.ts", new Set(["stage"])],
]);

export default rule("Reserve touchAction none for drag handles.", (context) => ({
  Property(node) {
    if (readName(node.key) !== "touchAction" || literal(node.value) !== "none") return;
    const path = context.filename.replaceAll("\\", "/");
    const allowed = [...dragHandles].find(([file]) => path.endsWith(file))?.[1];

    let style;

    for (let parent = node.parent; parent; parent = parent.parent) {
      if (parent.type !== "Property") continue;

      if (allowed?.has(readName(parent.key))) return;
      style ??= readName(parent.key);
    }

    context.report({
      node,
      message:
        `touchAction "none"${style === undefined ? "" : ` on "${style}"`} blocks scrolling ` +
        `and pinch-zoom wherever a finger lands. Use "manipulation" for a control. Register ` +
        `a drag handle in dragHandles in scripts/oxlint/primitives/rules/drag-only-touch-action.js ` +
        `only if it tracks ` +
        `the pointer itself.`,
    });
  },
}));
