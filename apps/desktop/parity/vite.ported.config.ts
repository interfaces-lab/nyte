import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";
import appConfig from "../vite.config.ts";

const parityDir = fileURLToPath(new URL(".", import.meta.url));

export default mergeConfig(
  appConfig,
  defineConfig({
    root: parityDir,
    base: "./",
    build: {
      emptyOutDir: true,
      rollupOptions: { input: resolve(parityDir, "ported.html") },
    },
  }),
);
