import type { Configuration } from "electron-builder";
import config from "../../electron-builder.config.ts";

export default {
  ...config,
  extraMetadata: { ...config.extraMetadata, main: "bench/window/electron-main.mjs" },
  files: [
    ...config.files,
    "!out/bench{,/**/*}",
    "bench/window/electron-main.mjs",
    "bench/window/probe-preload.cjs",
  ],
} satisfies Configuration;
