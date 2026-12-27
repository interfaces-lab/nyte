// The desktop renderer from the last commit with redesign.patch on it, and the shipped kit's sample server for its
// socket. It is built from a copy, so neither the app on disk nor unfinished work there matters. A hunk that no longer
// fits the app stops the build.
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync } from "node:fs";
import { resolve } from "node:path";
import { mergeConfig } from "vite";

const here = import.meta.dirname;
const root = resolve(here, "../../../..");
const copy = resolve(here, "out/source");

rmSync(copy, { recursive: true, force: true });
mkdirSync(copy, { recursive: true });
const app = execFileSync("git", ["archive", "HEAD", "apps/desktop", "tsconfig.base.json"], { cwd: root, maxBuffer: 1 << 30 });
execFileSync("tar", ["-x", "-C", copy], { input: app });
// Outside a repository, as far as Git knows, so it patches the files here and not the checkout's.
execFileSync("git", ["apply", resolve(here, "redesign.patch")], { cwd: copy, stdio: "inherit", env: { ...process.env, GIT_CEILING_DIRECTORIES: resolve(here, "out") } });
symlinkSync(resolve(root, "apps/desktop/node_modules"), resolve(copy, "apps/desktop/node_modules"));

const { default: desktop } = await import(resolve(copy, "apps/desktop/vite.config.ts"));
const renderer = resolve(copy, "apps/desktop/src/renderer");

const sampleServer = {
  name: "sample-server",
  enforce: "pre",
  resolveId: {
    filter: { id: /^@nyte-ai\/sdk\/connect$/u },
    handler: (_, importer) => (importer?.startsWith(renderer) ? resolve(root, "design/prototypes/capture/connect.ts") : null),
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

export default mergeConfig(desktop, {
  root: renderer,
  logLevel: "warn",
  plugins: [sampleServer, rawIcons],
  build: { outDir: resolve(here, "out/app"), emptyOutDir: true, minify: false, cssMinify: false, cssCodeSplit: false },
});
