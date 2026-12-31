import { spawnSync } from "node:child_process";
import { createReadStream } from "node:fs";
import { copyFile, mkdir, mkdtemp, stat } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- repo build scripts share scripts/terminal.mjs without making root a package dependency
import { createTerminal } from "../../../scripts/terminal.mjs";

const term = createTerminal();

if (process.platform !== "darwin" || process.arch !== "arm64") {
  term.fail("The update test requires an Apple Silicon Mac.");
  process.exit(1);
}

const desktop = fileURLToPath(new URL("../", import.meta.url));

const PACKAGES = ["server", "@nyte-ai/agent", "@nyte-ai/desktop", "@nyte-ai/tui"];

const directory = await mkdtemp(join(tmpdir(), "nyte-update-test-"));

const feed = join(directory, "feed");

await mkdir(feed);

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });

  if (result.error) throw result.error;

  if (result.status !== 0) throw new Error(`${command} failed with exit code ${result.status}`);
}

const versions = ["1.0.0", "1.0.1"];

for (const [index, version] of versions.entries()) {
  term.heading(`${index + 1}/${versions.length}`, `Building Nyte Update Test ${version}`);
  const env = {
    ...process.env,
    NYTE_DESKTOP_BUILD: "Nyte Update Test",
    NYTE_RELEASE_VERSION: version,
  };

  run("pnpm", ["exec", "turbo", "build", ...PACKAGES.map((name) => `--filter=${name}`)], {
    cwd: join(desktop, "..", ".."),
    env,
  });
  run(
    "node",
    [
      "node_modules/electron-builder/out/cli/cli.js",
      "--config",
      "electron-builder.config.ts",
      "--mac",
      "zip",
      "--arm64",
      "--publish",
      "never",
      `--config.directories.output=${join(directory, version)}`,
    ],
    { cwd: desktop, env },
  );
}

const files = new Map([
  ["/latest-mac.yml", "application/yaml"],
  ["/Nyte-1.0.1-mac-arm64.zip", "application/zip"],
]);

for (const name of files.keys()) await copyFile(join(directory, "1.0.1", name), join(feed, name));

const server = createServer((request, response) => void serve(request, response));

server.listen(8917, "127.0.0.1", () => {
  const app = join(directory, "1.0.0", "mac-arm64", "Nyte Update Test.app");

  term.done(
    "Serving Nyte 1.0.1 update feed",
    [
      ["Feed", "http://localhost:8917"],
      ["Logs", "~/Library/Application Support/Nyte Update Test/updates.log"],
      ["Work dir", directory],
      ["Steps", "Choose Nyte Update Test › Check for Updates…, then Restart to Update."],
    ],
    [
      { label: "Open 1.0.0", command: `open ${JSON.stringify(app)}` },
      { label: "Clean up when done", command: `rm -rf ${JSON.stringify(directory)}` },
    ],
  );
});

async function serve(request, response) {
  const name = new URL(request.url ?? "/", "http://localhost").pathname;
  const type = files.get(name);

  if (type === undefined || (request.method !== "GET" && request.method !== "HEAD")) {
    response.writeHead(404).end();

    return;
  }

  const path = join(feed, name);
  const { size } = await stat(path);

  response.writeHead(200, { "Content-Type": type, "Content-Length": size });
  term.note(`${request.method} ${name}`);

  if (request.method === "HEAD") response.end();
  else await pipeline(createReadStream(path), response).catch(() => response.destroy());
}
