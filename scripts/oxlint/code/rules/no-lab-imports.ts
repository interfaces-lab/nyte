import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const LAB = "@nyte-ai/lab";

const packageNames = new Map<string, string | null>();

function packageNameAt(directory: string): string | null {
  const known = packageNames.get(directory);

  if (known !== undefined) return known;

  const manifest = join(directory, "package.json");
  const parent = dirname(directory);
  let name: string | null = null;

  if (existsSync(manifest)) {
    const parsed: unknown = JSON.parse(readFileSync(manifest, "utf8"));

    name =
      typeof parsed === "object" &&
      parsed !== null &&
      "name" in parsed &&
      typeof parsed.name === "string"
        ? parsed.name
        : "";
  } else if (parent !== directory) {
    name = packageNameAt(parent);
  }

  packageNames.set(directory, name);
  return name;
}

export const noLabImportsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow importing the lab from outside it; the lab depends on everything else.",
    },
    messages: {
      lab: '"{{source}}" imports the lab, and nothing outside packages/lab may. Move what you need into the package that owns it and import it from there.',
    },
  },
  createOnce(context) {
    const inspectSource = (source: ESTree.Node | null | undefined) => {
      if (source?.type !== "Literal" || typeof source.value !== "string") return;
      if (source.value !== LAB && !source.value.startsWith(`${LAB}/`)) return;
      if (packageNameAt(dirname(context.filename)) === LAB) return;

      context.report({ node: source, messageId: "lab", data: { source: source.value } });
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
      CallExpression(node) {
        if (node.callee.type === "Identifier" && node.callee.name === "require") {
          inspectSource(node.arguments[0]);
        }
      },
    };
  },
});
