import { defineConfig } from "oxfmt";

export default defineConfig({
  ignorePatterns: [
    "**/*.md",
    "output/**",
    "apps/web/content/cloud/headless/*.mdx",
    "!apps/web/content/cloud/headless/index.mdx",
    "**/routeTree.gen.ts",
    "packages/sdk/src/server/api.gen.ts",
    "packages/ai/src/providers/data/**",
    "packages/ai/src/providers/snapshots/**",
    "**/*-snapshots/**",
    "**/.local/**",
    "packages/host/test/fixtures/language/**",
    "packages/host/src/local/language/servers/vscode-json-schemas.json",
  ],
});
