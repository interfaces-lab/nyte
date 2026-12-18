import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { IncomingMessage, RequestOptions, Server, ServerResponse } from "node:http";
import { registerHooks } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { MessageBoxOptions } from "electron";
import type { DownloadOptions } from "builder-util-runtime";
import type { MacUpdater as MacUpdaterClass } from "electron-updater";
import type { AppAdapter } from "electron-updater/out/AppAdapter";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import type { UpdateChannel, UpdateState } from "../../shared/update-state.ts";
import { followChannel } from "./update-channel.ts";
import { createUpdateController } from "./update-controller.ts";

const squirrel = {
  on: vi.fn(),
  once: vi.fn(),
  removeListener: vi.fn(),
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(),
  quitAndInstall: vi.fn(),
};

let MacUpdater: typeof MacUpdaterClass;

let standFolder: string | undefined;

beforeAll(async () => {
  standFolder = await mkdtemp(join(tmpdir(), "nyte-electron-"));
  const stand = join(standFolder, "electron.cjs");
  Object.assign(globalThis, { __nyteSquirrel: squirrel });
  await writeFile(stand, "module.exports = { autoUpdater: globalThis.__nyteSquirrel };\n");
  registerHooks({
    resolve: (specifier, context, next) =>
      specifier === "electron" && context.parentURL?.includes("electron-updater") === true
        ? { url: pathToFileURL(stand).href, format: "commonjs", shortCircuit: true }
        : next(specifier, context),
  });
  ({ MacUpdater } = await import("electron-updater"));
});

afterAll(async () => {
  if (standFolder !== undefined) await rm(standFolder, { recursive: true, force: true });
});

const servers: Server[] = [];
const folders: string[] = [];

afterEach(async () => {
  for (const server of servers.splice(0)) server.close();
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

async function temporary(prefix: string): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), prefix));
  folders.push(folder);

  return folder;
}

interface Feed {
  readonly url: string;
  readonly requests: string[];
}

async function fakeFeed(input: {
  readonly channel: "latest" | "nightly";
  readonly version: string;
  readonly corrupt?: boolean;
}): Promise<Feed> {
  const zip = Buffer.from(`Nyte ${input.version}`);
  const name = `Nyte-${input.version}-mac-arm64.zip`;
  const sha512 = createHash("sha512")
    .update(input.corrupt === true ? Buffer.from("other bytes") : zip)
    .digest("base64");
  const yml = [
    `version: ${input.version}`,
    "files:",
    `  - url: ${name}`,
    `    sha512: ${sha512}`,
    `    size: ${String(zip.length)}`,
    `path: ${name}`,
    `sha512: ${sha512}`,
    "releaseDate: '2026-12-12T00:00:00.000Z'",
    "",
  ].join("\n");
  const files = new Map([
    [`/${input.channel}-mac.yml`, Buffer.from(yml)],
    [`/${name}`, zip],
  ]);
  const requests: string[] = [];
  const server = createServer((request: IncomingMessage, response: ServerResponse) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    requests.push(path);
    const body = files.get(path);

    if (body === undefined) {
      response.writeHead(404).end();

      return;
    }

    response.writeHead(200, { "Content-Length": body.length }).end(body);
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  if (address === null || typeof address === "string") throw new Error("The feed has no port.");

  return { url: `http://127.0.0.1:${String(address.port)}`, requests };
}

async function updaterFor(version: string, channel: UpdateChannel, feed: Feed) {
  const folder = await temporary("nyte-updates-");
  const config = join(folder, "app-update.yml");
  await writeFile(
    config,
    `provider: generic\nurl: ${feed.url}\nupdaterCacheDirName: nyte-updater\n`,
  );

  const app: AppAdapter = {
    version,
    name: "Nyte",
    isPackaged: true,
    appUpdateConfigPath: config,
    userDataPath: folder,
    baseCachePath: folder,
    whenReady: () => Promise.resolve(),
    relaunch: () => undefined,
    quit: () => undefined,
    onQuit: () => undefined,
  };
  const updater = new MacUpdater({ provider: "generic", url: feed.url }, app);
  const { configureRequestOptions, configureRequestUrl, HttpExecutor } =
    await import("builder-util-runtime");
  const { request } = await import("node:http");

  class NodeExecutor extends HttpExecutor<ReturnType<typeof request>> {
    createRequest(options: RequestOptions, callback: (response: IncomingMessage) => void) {
      return request(options, callback);
    }

    download(url: URL, destination: string, options: DownloadOptions): Promise<string> {
      return options.cancellationToken.createPromise((resolve, reject, onCancel) => {
        const requestOptions = { headers: options.headers ?? undefined };
        configureRequestUrl(url, requestOptions);
        configureRequestOptions(requestOptions);
        this.doDownload(
          requestOptions,
          {
            destination,
            options,
            onCancel,
            callback: (error) =>
              error === null || error === undefined ? resolve(destination) : reject(error),
            responseHandler: null,
          },
          0,
        );
      });
    }
  }

  Object.assign(updater, { httpExecutor: new NodeExecutor() });
  updater.logger = null;
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = false;
  followChannel(updater, channel);
  updater.setFeedURL({ provider: "generic", url: feed.url });

  return { updater, folder };
}

async function click(
  version: string,
  channel: UpdateChannel,
  feed: Feed,
  adjust: (updater: MacUpdaterClass) => void = () => undefined,
) {
  const { updater, folder } = await updaterFor(version, channel, feed);
  adjust(updater);
  const states: UpdateState[] = [];
  const dialogs: MessageBoxOptions[] = [];
  const logs: string[] = [];
  const controller = createUpdateController({
    updater,
    currentVersion: version,
    activity: async () => ({ runs: 1, jobs: 0 }),
    confirmQuit: () => true,
    beforeInstall: async () => undefined,
    publish: (state) => void states.push(state),
    message: async (options) => {
      dialogs.push(options);

      return { response: 1 };
    },
    log: (event) => void logs.push(event),
  });

  await controller.click();

  return { controller, states, dialogs, logs, folder };
}

describe.skipIf(process.platform !== "darwin")("updates from a fake feed", () => {
  test("a stable app downloads a newer stable release from latest-mac.yml and offers it", async () => {
    const feed = await fakeFeed({ channel: "latest", version: "0.4.1" });
    const { controller, dialogs, logs, folder } = await click("0.4.0", "stable", feed);

    expect(feed.requests).toEqual(["/latest-mac.yml", "/Nyte-0.4.1-mac-arm64.zip"]);
    expect(logs).toEqual(["check-started", "update-available", "update-downloaded"]);
    expect(controller.state()).toEqual({ kind: "ready", version: "0.4.1" });
    expect(dialogs).toMatchObject([
      {
        message: "Nyte 0.4.1 is ready to install",
        detail: "Nyte restarts without stopping 1 running chat.",
        buttons: ["Restart to Update", "Later"],
      },
    ]);
    expect(
      await readFile(
        join(folder, "nyte-updater", "pending", "Nyte-0.4.1-mac-arm64.zip"),
        "utf8",
      ).catch(() => undefined),
    ).toBe("Nyte 0.4.1");
    expect(squirrel.quitAndInstall).not.toHaveBeenCalled();
  });

  test("a nightly app follows nightly-mac.yml", async () => {
    const feed = await fakeFeed({ channel: "nightly", version: "0.4.0-nightly.20261213.5" });
    const { controller } = await click("0.4.0-nightly.20261212.9", "nightly", feed);

    expect(feed.requests[0]).toBe("/nightly-mac.yml");
    expect(controller.state()).toEqual({ kind: "ready", version: "0.4.0-nightly.20261213.5" });
  });

  test("the same version is up to date, and a ZIP that fails its checksum is refused", async () => {
    const current = await fakeFeed({ channel: "latest", version: "0.4.0" });
    const upToDate = await click("0.4.0", "stable", current);

    expect(upToDate.dialogs).toMatchObject([{ message: "Nyte 0.4.0 is up to date" }]);
    expect(current.requests).toEqual(["/latest-mac.yml"]);

    const corrupt = await fakeFeed({ channel: "latest", version: "0.4.1", corrupt: true });
    const refused = await click("0.4.0", "stable", corrupt);

    expect(refused.dialogs).toMatchObject([{ message: "Couldn't download Nyte 0.4.1" }]);
    expect(refused.controller.state()).toMatchObject({ kind: "failed", version: "0.4.1" });
  });

  test.each([
    { channel: "stable", feed: "latest", old: "0.3.3" },
    { channel: "nightly", feed: "nightly", old: "0.3.4-nightly.20261210.1945" },
  ] as const)("the old app's $old on $feed is never offered to 0.4.0", async (input) => {
    const feed = await fakeFeed({ channel: input.feed, version: input.old });
    const { controller, dialogs } = await click("0.4.0", input.channel, feed);

    expect(feed.requests).toEqual([`/${input.feed}-mac.yml`]);
    expect(controller.state()).toEqual({ kind: "current" });
    expect(dialogs).toMatchObject([{ message: "Nyte 0.4.0 is up to date" }]);
  });

  test("the old app is refused even by an updater that allows a downgrade", async () => {
    const feed = await fakeFeed({ channel: "latest", version: "0.3.3" });
    const { controller, dialogs, logs } = await click("0.4.0", "stable", feed, (updater) => {
      updater.allowDowngrade = true;
    });

    expect(feed.requests).toEqual(["/latest-mac.yml"]);
    expect(logs).toEqual(["check-started", "update-refused"]);
    expect(controller.state()).toEqual({ kind: "current" });
    expect(dialogs).toMatchObject([{ message: "Nyte 0.4.0 is up to date" }]);
  });
});
