import { defineConfig } from "oxfmt";

export default defineConfig({
  ignorePatterns: [
    "**/*.md",
    "**/routeTree.gen.ts",
    "packages/sdk/src/server/api.gen.ts",
    "**/*-snapshots/**",
    "**/.local/**",
    "apps/web/public/**",
    "design/**",
    "**/testdata/**",
  ],
});
