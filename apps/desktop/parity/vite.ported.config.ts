import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import appConfig from "../vite.config.ts";

const parityDir = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  ...appConfig,
  root: parityDir,
  base: "./",
  build: {
    ...appConfig.build,
    emptyOutDir: true,
    rolldownOptions: { input: resolve(parityDir, "ported.html") },
  },
});
