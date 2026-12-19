import { basename, sep } from "node:path";

import { defineRule } from "@oxlint/plugins";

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

export const flatSourceRule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Keep app source in flat feature folders under src/, with no generic folders and no barrel files.",
    },
    messages: {
      depth:
        "src/{{path}} is not in a feature folder directly under src/. Move it to src/<feature>/{{file}}, the flat folder of the feature that owns it.",
      generic:
        "src/{{folder}}/ is named for a kind of code, not a feature. Move {{file}} into the feature folder that owns it.",
      barrel:
        "src/{{path}} is a barrel file. Delete it and import each name from the file that defines it.",
    },
  },
  createOnce(context) {
    return {
      Program(program) {
        const path = context.filename.split(`${sep}src${sep}`).at(-1) ?? "";
        const parts = path.split(sep);
        const [folder] = parts;
        const file = basename(path);

        if (folder === "app") return;

        if (parts.length !== 2) {
          context.report({ node: program, messageId: "depth", data: { path, file } });
        } else if (GENERIC_FOLDERS.has(folder ?? "")) {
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
