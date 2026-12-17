import { existsSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";

import { defineRule } from "@oxlint/plugins";

const ROUTES = "app";

const GENERIC_FOLDERS = new Set([
  "common",
  "helpers",
  "hooks",
  "lib",
  "misc",
  "services",
  "shared",
  "util",
  "utils",
]);

const packageRoots = new Map<string, string | null>();

function findPackageRoot(path: string): string | null {
  const known = packageRoots.get(path);

  if (known !== undefined) return known;

  const parent = dirname(path);
  const root = existsSync(join(path, "package.json"))
    ? path
    : parent === path
      ? null
      : findPackageRoot(parent);

  packageRoots.set(path, root);
  return root;
}

export const flatSourceRule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Keep app source in flat feature folders under src/, with no generic folders and no barrel files.",
    },
    messages: {
      depth:
        "{{path}} is not one level under src/. Feature code lives in its owning flat folder: move it to src/<feature>/{{file}}.",
      generic:
        "src/{{folder}}/ is named for a kind of code, not a feature. Move {{file}} into the feature folder that owns it.",
      barrel:
        "{{path}} is a barrel file. Delete it and import each name from the file that defines it.",
    },
  },
  createOnce(context) {
    return {
      Program(program) {
        const root = findPackageRoot(dirname(context.filename));

        if (root === null) return;

        const parts = relative(root, context.filename).split(sep);

        if (parts[0] !== "src" || parts[1] === ROUTES) return;

        const path = parts.join("/");
        const file = basename(context.filename);
        const folder = parts[1] ?? "";

        if (parts.length !== 3) {
          context.report({ node: program, messageId: "depth", data: { path, file } });
        } else if (GENERIC_FOLDERS.has(folder)) {
          context.report({ node: program, messageId: "generic", data: { folder, file } });
        }

        const reexportsOnly =
          program.body.length > 0 &&
          program.body.every(
            (statement) =>
              statement.type === "ExportAllDeclaration" ||
              (statement.type === "ExportNamedDeclaration" && statement.source !== null),
          );

        if (/^index\.[cm]?[jt]sx?$/.test(file) || reexportsOnly) {
          context.report({ node: program, messageId: "barrel", data: { path } });
        }
      },
    };
  },
});
