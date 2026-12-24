// The desktop renderer as it ships, with a sample server in place of the socket.
import { resolve } from "node:path";
import { mergeConfig } from "vite";
import app from "../../../../apps/desktop/vite.config.ts";

const here = import.meta.dirname;
const renderer = resolve(here, "../../../../apps/desktop/src/renderer");

const sampleServer = {
  name: "sample-server",
  enforce: "pre",
  resolveId: {
    filter: { id: /^@nyte-ai\/sdk\/connect$/u },
    handler: (_, importer) => (importer?.startsWith(renderer) ? resolve(here, "connect.ts") : null),
  },
};

// Elyx draws no SVG masks. Central Icons can draw their shapes directly instead.
const rawIcons = {
  name: "raw-icons",
  transform: {
    filter: { id: /@central-icons-react\/.*\.mjs/u },
    handler: (code) => ({ code: code.replaceAll('="masked"', '="raw"'), map: null }),
  },
};

export default mergeConfig(app, {
  root: renderer,
  logLevel: "warn",
  plugins: [sampleServer, rawIcons],
  build: { outDir: resolve(here, "app"), emptyOutDir: true, minify: false, cssMinify: false, cssCodeSplit: false },
});
