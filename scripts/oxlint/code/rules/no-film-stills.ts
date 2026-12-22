import { defineRule } from "@oxlint/plugins";

import type { ESTree } from "@oxlint/plugins";

const PICTURE = /\.(?:png|jpe?g|webp|gif|avif|bmp)(?:[?#].*)?$/iu;
const REEL = "reel.json";
const LOADERS = new Set(["TextureLoader", "ImageLoader", "ImageBitmapLoader"]);
const DECODERS = new Set(["createImageBitmap", "Image"]);

function names(node: ESTree.Node): string | undefined {
  if (node.type === "Identifier") return node.name;
  if (node.type === "MemberExpression" && node.property.type === "Identifier") {
    return node.property.name;
  }
  return undefined;
}

function picturePath(value: string): boolean {
  return PICTURE.test(value);
}

export const noFilmStillsRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description: "Disallow pictures in a film: every surface is live HTML drawn at render time.",
    },
    messages: {
      still:
        "A film draws its surfaces live: mount the actor and draw it with HTML-in-Canvas (a live roll), at the output's resolution. Draw icons and glyphs as SVG or CSS. No screenshots, captured footage or image files.",
    },
  },
  createOnce(context) {
    const report = (node: ESTree.Node) => context.report({ node, messageId: "still" });

    return {
      ImportDeclaration(node) {
        if (picturePath(node.source.value)) {
          report(node.source);
          return;
        }
        if (node.source.value !== "three") return;
        for (const specifier of node.specifiers) {
          if (
            specifier.type === "ImportSpecifier" &&
            specifier.imported.type === "Identifier" &&
            LOADERS.has(specifier.imported.name)
          ) {
            report(specifier);
          }
        }
      },
      ImportExpression(node) {
        if (node.source.type === "Literal" && typeof node.source.value === "string") {
          if (picturePath(node.source.value)) report(node.source);
        }
      },
      Literal(node) {
        if (typeof node.value === "string" && node.value.includes(REEL)) report(node);
      },
      TemplateElement(node) {
        if (node.value.raw.includes(REEL)) report(node);
      },
      CallExpression(node) {
        const name = names(node.callee);
        if (name !== undefined && DECODERS.has(name)) report(node);
      },
      NewExpression(node) {
        const name = names(node.callee);
        if (name !== undefined && (DECODERS.has(name) || LOADERS.has(name))) report(node);
      },
    };
  },
});
