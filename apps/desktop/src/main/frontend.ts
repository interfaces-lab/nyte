import { createHash } from "node:crypto";
import { readFile, realpath, rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { app, dialog, session } from "electron";
import type { BrowserWindow, Rectangle, Session } from "electron";
import { Type } from "typebox";
import type { Static } from "typebox";
import { Value } from "typebox/value";
import { errorMessage } from "../shared/error-message.ts";
import { serial } from "../shared/serial.ts";
import { guardAppSession } from "./app-permissions.ts";
import { installProxyCredential } from "./local-proxy.ts";
import type { LocalProxyHandle, Renderer, Renderers } from "./local-proxy.ts";
import type { StandardMenuOptions } from "./standard-menus.ts";
import { buildFile } from "./ui-files.ts";
import { writeAtomically } from "./write-atomically.ts";

const Build = Type.Object({ kind: Type.Literal("build"), folder: Type.String() });

type Build = Static<typeof Build>;

interface FrontendPorts {
  readonly path: string;
  readonly proxies: () => readonly Pick<LocalProxyHandle, "origin" | "customToken">[];
  readonly windows: () => readonly BrowserWindow[];
  readonly origin: (window: BrowserWindow) => string | undefined;
  readonly open: (origin?: string, bounds?: Rectangle) => BrowserWindow;
  readonly keep: (act: () => Promise<boolean>) => Promise<boolean>;
  readonly changed: () => void;
}

export interface DesktopFrontend extends Renderers {
  readonly custom: Build | undefined;
  readonly session: Session | undefined;
  start(): Promise<void>;
  choose(build: Build): Promise<void>;
  restore(): Promise<void>;
  stop(): void;
}

interface Active {
  readonly source: Build;
  readonly session: Session;
}

/** Keeps the trusted frontend for chat windows. Settings and Code stay on the default session. */
export function desktopFrontend(ports: FrontendPorts): DesktopFrontend {
  const changes = serial();
  let active: Active | undefined;

  const stop = (): void => {
    if (active === undefined) return;
    active.session.webRequest.onBeforeSendHeaders(null);
    active.session.flushStorageData();
    void active.session.closeAllConnections();
    active = undefined;
  };

  const switchTo = async (next: Build | undefined): Promise<void> => {
    await ports.keep(async () => {
      if (next === undefined) await forget(ports.path);
      else await writeAtomically(ports.path, JSON.stringify(next));

      stop();
      if (next !== undefined) active = activate(next, ports);
      const windows = ports.windows();

      for (const window of windows) {
        ports.open(ports.origin(window), window.getNormalBounds());
        window.destroy();
      }
      if (windows.length === 0) ports.open();
      ports.changed();

      return true;
    });
  };

  return {
    bundled: bundledFrontend(),
    get custom() {
      return active?.source;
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

        if (!Value.Check(Build, saved)) throw new Error("The saved frontend is invalid.");
        const source = await validate(saved);

        if (source.folder !== saved.folder) {
          throw new Error("The build folder now points elsewhere.");
        }
        active = activate(source, ports);
      } catch (cause) {
        await forget(ports.path);
        dialog.showErrorBox("Nyte opened the default frontend", errorMessage(cause));
      }
    },
    choose: (build) =>
      changes.run(async () => {
        const source = await validate(build);

        if (active?.source.folder === source.folder || !(await trust(source))) return;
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

function activate(source: Build, ports: FrontendPorts): Active {
  const id = createHash("sha256").update(source.folder).digest("hex");
  const isolated = session.fromPartition(`persist:frontend-${id}`);

  guardAppSession(isolated);
  installProxyCredential(isolated.webRequest, () =>
    ports.proxies().map(({ origin, customToken }) => ({ origin, token: customToken })),
  );

  return { source, session: isolated };
}

async function validate(source: Build): Promise<Build> {
  const folder = isAbsolute(source.folder)
    ? await realpath(source.folder).catch(() => undefined)
    : undefined;

  if (folder === undefined || (await buildFile(folder, "index.html")) === undefined) {
    throw new Error("Choose a build folder containing index.html.");
  }

  return { kind: "build", folder };
}

async function trust(source: Build): Promise<boolean> {
  const { response } = await dialog.showMessageBox({
    type: "warning",
    message: "Trust this frontend?",
    detail: `${source.folder}\n\nCode in this folder can read your chats, change files and run commands on connected computers. Nyte will reopen its chat windows and use this folder on future launches.`,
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
      defaultPath: frontend.custom?.folder,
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
