import { dirname, posix, resolve, sep } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

import { LAYER_ENTRIES, LAYER_TEST_FILES } from "../shared/app-layers.ts";

import type { LayerEntry } from "../shared/app-layers.ts";

interface Placement {
  readonly entry: LayerEntry;
  readonly root: string;
  readonly folder: string;
}

function place(path: string): Placement | null {
  const normalized = path.split(sep).join("/");

  for (const entry of LAYER_ENTRIES) {
    const marker = `/${entry.source}/`;
    const at = normalized.lastIndexOf(marker);

    if (at === -1) continue;

    const inner = normalized.slice(at + marker.length);

    return {
      entry,
      root: normalized.slice(0, at + marker.length),
      folder: inner.split("/")[0] ?? inner,
    };
  }

  return null;
}

export const noCrossSurfaceImportsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow one product surface of the app importing another; shared code lives in a shared layer.",
    },
    messages: {
      crossSurface:
        "{{from}}/ imports {{target}} from the {{to}} surface. Surfaces do not import each other: move it into a shared folder below both (components/ for UI, data/ for stores, lib/ for helpers), or have shell/ pass it in.",
    },
  },
  createOnce(context) {
    let importer: Placement | null = null;

    const inspectSource = (source: ESTree.Node | null | undefined) => {
      if (importer === null) return;
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      if (!source.value.startsWith("./") && !source.value.startsWith("../")) return;

      const target = posix.normalize(
        resolve(dirname(context.filename), source.value).split(sep).join("/"),
      );

      if (!target.startsWith(importer.root)) return;

      const inner = target.slice(importer.root.length);
      const to = inner.split("/")[0] ?? inner;

      if (to === importer.folder || !importer.entry.surfaces.has(to)) return;

      context.report({
        node: source,
        messageId: "crossSurface",
        data: { from: importer.folder, to, target: inner },
      });
    };

    return {
      before() {
        const placement = place(context.filename);

        importer =
          placement !== null &&
          placement.entry.surfaces.has(placement.folder) &&
          !LAYER_TEST_FILES.test(context.filename)
            ? placement
            : null;

        return importer !== null;
      },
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
