import { createHash } from "node:crypto";
import { unwatchFile, watchFile } from "node:fs";
import type { StatsListener } from "node:fs";
import { readFile, realpath, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { app, dialog, session } from "electron";
import type { BrowserWindow, Rectangle, Session } from "electron";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import type { ShellFrontend } from "../shared/bridge-contract.ts";
import { errorMessage } from "../shared/error-message.ts";
import { serial } from "../shared/serial.ts";
import { guardAppSession } from "./app-permissions.ts";
import { installProxyCredential } from "./local-proxy.ts";
import type { LocalProxyHandle, Renderer, Renderers } from "./local-proxy.ts";
import type { StandardMenuOptions } from "./standard-menus.ts";
import { buildFile } from "./ui-files.ts";
import { writeAtomically } from "./write-atomically.ts";

const Source = Type.Union([
  Type.Object({ kind: Type.Literal("build"), folder: Type.String() }),
  Type.Object({ kind: Type.Literal("server"), url: Type.String() }),
]);

type Source = Static<typeof Source>;

/** A frontend choice sent by the local Settings window. */
export const FrontendChange = Type.Union([Source, Type.Object({ kind: Type.Literal("default") })]);

interface FrontendPorts {
  readonly path: string;
  readonly proxies: () => readonly Pick<LocalProxyHandle, "origin" | "customToken">[];
  readonly windows: () => readonly BrowserWindow[];
  readonly origin: (window: BrowserWindow) => string | undefined;
  readonly open: (origin?: string, bounds?: Rectangle) => BrowserWindow;
  readonly keep: (act: () => Promise<boolean>) => Promise<boolean>;
  readonly changed: (current: ShellFrontend) => void;
}

export interface DesktopFrontend extends Renderers {
  readonly current: ShellFrontend;
  readonly session: Session | undefined;
  start(): Promise<void>;
  choose(source: Source): Promise<void>;
  restore(): Promise<void>;
  stop(): void;
}

interface Active {
  readonly source: Source;
  readonly renderer: Renderer;
  readonly session: Session;
  readonly unwatch?: () => void;
}

/** Keeps the trusted frontend for chat windows. Settings and Code stay on the default session. */
export function desktopFrontend(ports: FrontendPorts): DesktopFrontend {
  const changes = serial();
  let active: Active | undefined;

  const stop = (): void => {
    if (active === undefined) return;
    active.unwatch?.();
    active.session.webRequest.onBeforeSendHeaders(null);
    active.session.flushStorageData();
    void active.session.closeAllConnections();
    active = undefined;
  };

  const reload = async (source: Extract<Source, { kind: "build" }>): Promise<void> => {
    if (active?.source !== source || ports.windows().length === 0) return;
    await ports.keep(async () => {
      const entry = await buildFile(source.folder, "index.html");

      if (active?.source !== source || entry === undefined) return false;
      for (const window of ports.windows()) window.webContents.reloadIgnoringCache();

      return true;
    });
  };

  const activate = (source: Source): void => {
    const isolated = frontendSession(source, ports);

    if (source.kind === "server") {
      const url = new URL(source.url);
      const renderer: Renderer = {
        kind: "server",
        host: url.hostname === "[::1]" ? "::1" : "127.0.0.1",
        port: Number(url.port || 80),
      };

      active = { source, renderer, session: isolated };
      return;
    }
    const unwatch = watchBuild(source.folder, () => {
      void changes
        .run(() => reload(source))
        .catch((cause: unknown) =>
          dialog.showErrorBox("Couldn't reload the frontend", errorMessage(cause)),
        );
    });

    active = { source, renderer: source, session: isolated, unwatch };
  };

  const switchTo = async (next: Source | undefined): Promise<void> => {
    await ports.keep(async () => {
      if (next === undefined) await forget(ports.path);
      else await writeAtomically(ports.path, JSON.stringify(next));

      stop();
      if (next !== undefined) activate(next);
      const windows = ports.windows();

      for (const window of windows) {
        ports.open(ports.origin(window), window.getNormalBounds());
        window.destroy();
      }
      if (windows.length === 0) ports.open();
      ports.changed(next ?? { kind: "default" });

      return true;
    });
  };

  return {
    bundled: bundledFrontend(),
    get current() {
      return active?.source ?? { kind: "default" as const };
    },
    get custom() {
      return active?.renderer;
    },
    get session() {
      return active?.session;
    },
    async start() {
      try {
        const text = await readFile(ports.path, "utf8").catch((cause: unknown) => {
          if (cause instanceof Error && "code" in cause && cause.code === "ENOENT") {
            return undefined;
          }
          throw cause;
        });

        if (text === undefined) return;
        const saved: unknown = JSON.parse(text);

        if (!Value.Check(Source, saved)) throw new Error("The saved frontend is invalid.");
        const source = await validate(saved);

        if (source.kind === "build" && saved.kind === "build" && source.folder !== saved.folder) {
          throw new Error("The build folder now points elsewhere.");
        }
        if (source.kind === "server" && !(await trust(source))) {
          await forget(ports.path);
          return;
        }
        activate(source);
      } catch (cause) {
        await forget(ports.path);
        dialog.showErrorBox("Nyte opened the default frontend", errorMessage(cause));
      }
    },
    choose: (candidate) =>
      changes.run(async () => {
        const source = await validate(candidate);

        const current = active?.source;
        const same =
          source.kind === "build"
            ? current?.kind === "build" && current.folder === source.folder
            : current?.kind === "server" && current.url === source.url;

        if (same) return;
        if (!(await trust(source))) return;
        await switchTo(source);
      }),
    restore: () =>
      changes.run(async () => {
        if (active !== undefined) await switchTo(undefined);
      }),
    stop,
  };
}

function bundledFrontend(): Renderer {
  const port = Number(process.env["NYTE_RENDERER_PORT"]);

  return port > 0
    ? { kind: "server", port }
    : {
        kind: "bundle",
        folder: app.isPackaged
          ? join(process.resourcesPath, "ui")
          : join(import.meta.dirname, "../renderer"),
      };
}

async function forget(path: string): Promise<void> {
  try {
    await rm(path, { force: true });
  } catch (cause) {
    dialog.showErrorBox(
      "Couldn't clear the saved frontend",
      `Nyte may open it again on launch.\n\n${errorMessage(cause)}`,
    );
  }
}

function frontendSession(source: Source, ports: FrontendPorts): Session {
  const id = createHash("sha256")
    .update(source.kind === "build" ? source.folder : source.url)
    .digest("hex");
  const isolated = session.fromPartition(`persist:frontend-${id}`);

  guardAppSession(isolated);
  installProxyCredential(isolated.webRequest, () =>
    ports.proxies().map(({ origin, customToken }) => ({ origin, token: customToken })),
  );

  return isolated;
}

const REBUILD_INTERVAL_MS = 750;

function watchBuild(folder: string, reload: () => void): () => void {
  const entry = join(folder, "index.html");
  const changed: StatsListener = (now, before) => {
    if (!now.isFile() || now.size === 0) return;
    if (now.mtimeMs !== before.mtimeMs || now.size !== before.size || now.ino !== before.ino) {
      reload();
    }
  };

  watchFile(entry, { interval: REBUILD_INTERVAL_MS, persistent: false }, changed);

  return () => unwatchFile(entry, changed);
}

async function validate(source: Source): Promise<Source> {
  if (source.kind === "server") return developmentServer(source.url);
  const folder = isAbsolute(source.folder)
    ? await realpath(source.folder).catch(() => undefined)
    : undefined;

  if (folder === undefined || (await buildFile(folder, "index.html")) === undefined) {
    throw new Error("Choose a build folder containing index.html.");
  }

  return { kind: "build", folder };
}

async function developmentServer(input: string): Promise<Source> {
  const text = input.trim();
  const url = URL.parse(text);

  if (
    url === null ||
    url.port === "0" ||
    !/^http:\/\/(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?\/?$/iu.test(text)
  ) {
    throw new Error("Enter a local HTTP address such as http://localhost:5173.");
  }
  const hosts = url.hostname === "localhost" ? ["127.0.0.1", "[::1]"] : [url.hostname];
  const signal = AbortSignal.timeout(3000);

  for (const host of hosts) {
    url.hostname = host;
    const page = await fetch(url, {
      signal,
      redirect: "manual",
      headers: { Accept: "text/html" },
    }).catch(() => undefined);

    if (page === undefined) continue;
    await page.body?.cancel();
    if (!page.ok || !/^text\/html(?:;|$)/iu.test(page.headers.get("content-type") ?? "")) {
      throw new Error("The development server must return HTML at its root without redirecting.");
    }

    return { kind: "server", url: url.origin };
  }

  throw new Error(`Couldn't reach ${text}. Check that the development server is running.`);
}

async function trust(source: Source): Promise<boolean> {
  const location = source.kind === "build" ? source.folder : source.url;
  const persistence =
    source.kind === "build"
      ? "Nyte will use this folder on future launches."
      : "Nyte will ask again on launch because another app can use this port.";
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "Trust this frontend?",
    detail: `${location}\n\nThis frontend can read chats, change files and run commands on connected computers. Nyte will reopen its chat windows. ${persistence}`,
    buttons: ["Trust and Open", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    noLink: true,
  });

  return response === 0;
}

/** Keeps both frontend selection and recovery available when a page cannot load. */
export function frontendMenu(
  frontend: DesktopFrontend,
): NonNullable<StandardMenuOptions["frontend"]> {
  const choose = async (): Promise<void> => {
    const result = await dialog.showOpenDialog({
      title: "Choose Frontend Build Folder",
      properties: ["openDirectory"],
      defaultPath: frontend.current.kind === "build" ? frontend.current.folder : undefined,
    });
    const folder = result.filePaths[0];

    if (!result.canceled && folder !== undefined) await frontend.choose({ kind: "build", folder });
  };
  const failed = (cause: unknown): void =>
    dialog.showErrorBox("Couldn't switch frontends", errorMessage(cause));

  return {
    choose: () => void choose().catch(failed),
    restore: () => void frontend.restore().catch(failed),
    active: () => frontend.custom !== undefined,
  };
}
