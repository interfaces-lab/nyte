import { stat } from "node:fs/promises";
import { join } from "node:path";
import type { ServerSpec } from "../spec.ts";
import { findPackage } from "./packages.ts";

const LANGUAGE = {
  inlayHints: {
    parameterNames: { enabled: "literals", suppressWhenArgumentMatchesName: true },
    parameterTypes: { enabled: true },
    enumMemberValues: { enabled: true },
  },
} as const;

export const TSC: ServerSpec = {
  name: "tsc",
  languages: ["typescript"],
  rootMarkers: ["tsconfig.json", "jsconfig.json", "package.json"],
  program: "tsc",
  arguments: ["--lsp", "--stdio"],
  installHint: "Install TypeScript 7 or newer in the project: npm install --save-dev typescript",
  initializationOptions: { runExternalCode: true },
  settings: { "js/ts": LANGUAGE },
  serves: async (root) => (await findNativeTypeScript(root)) !== null,
  async findScript(root) {
    const typescript = await findNativeTypeScript(root);

    return typescript === null ? null : join(typescript.folder, "bin", "tsc");
  },
};

export async function findNativeTypeScript(
  root: string,
): Promise<{ readonly folder: string; readonly version: string } | null> {
  const typescript = await findPackage(root, "typescript");

  if (typescript === null) return null;

  return (await stat(join(typescript.folder, "lib", "tsserver.js")).catch(() => null)) === null
    ? typescript
    : null;
}
