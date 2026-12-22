import { join } from "node:path";
import process from "node:process";
import { first } from "@nyte-ai/sdk/server";
import { app, clipboard, Menu, nativeImage, nativeTheme, Tray } from "electron";
import type { MenuItemConstructorOptions, NativeImage } from "electron";
import { updateLabel } from "../shared/update-label.ts";
import type { UpdateState } from "../shared/update-state.ts";
import { menuChats } from "./host-menu.ts";
import { readHostStatus } from "./host-status.ts";
import type { HostIssue, HostProbe, HostReading, HostStatus } from "./host-status.ts";
import type { ServerLink } from "./server-link.ts";

const HEADER_ICON_POINTS = 32;

const STATUS_LABELS = {
  running: "Running",
  restarting: "Restarting",
  issues: "Running with Issues",
  stopped: "Stopped",
} as const satisfies Readonly<Record<HostStatus, string>>;

const STATUS_COLORS = {
  running: [52, 199, 89],
  restarting: [255, 159, 10],
  issues: [255, 159, 10],
  stopped: [255, 59, 48],
} as const satisfies Readonly<Record<HostStatus, readonly [number, number, number]>>;

const ISSUE_LABELS = {
  engine: "The server's engine isn't running",
  unreachable: "Nyte couldn't start the server",
  "update-host": "Update almost done",
} as const satisfies Readonly<Record<HostIssue, string>>;

interface HostTrayOptions {
  readonly link: ServerLink;
  /** What the app knows of the server beyond the connection: starting, another build, failed. */
  process(): Pick<HostProbe, "starting" | "stale" | "failed">;
  /** Starts the server the app ships, offered while none runs. */
  start?(): void;
  checkForUpdates(): void;
  updateState(): UpdateState;
  /** Whether a build `pnpm install:desktop` staged is waiting to be restarted into. */
  staged(): boolean;
  openApp(): void;
  openChat(id: string): void;
  openSettings(): void;
}

export interface HostTray {
  refresh(): void;
}

export function createHostTray(options: HostTrayOptions): HostTray {
  const icon = nativeImage.createFromPath(resourcePath("trayTemplate.png"));
  icon.setTemplateImage(true);
  const tray = new Tray(icon);

  const appIcons = {
    day: nativeImage.createFromPath(resourcePath("icon-day.png")),
    night: nativeImage.createFromPath(resourcePath("icon.png")),
  };

  let reading: HostReading = { status: "stopped", issues: [] };
  let probing: Promise<void> | undefined;

  const refresh = (): Promise<void> => {
    if (tray.isDestroyed()) return Promise.resolve();

    probing ??= probe(options).then(
      (next) => {
        probing = undefined;
        reading = next.reading;
        if (tray.isDestroyed()) return;
        tray.setToolTip(`Nyte Server: ${STATUS_LABELS[reading.status]}`);
      },
      () => {
        probing = undefined;
      },
    );

    return probing;
  };

  const show = async (): Promise<void> => {
    await refresh();

    tray.popUpContextMenu(
      Menu.buildFromTemplate(
        items(
          options,
          reading,
          badgedIcon(
            nativeTheme.shouldUseDarkColors ? appIcons.night : appIcons.day,
            STATUS_COLORS[reading.status],
          ),
        ),
      ),
    );
  };

  tray.on("click", () => void show());
  tray.on("right-click", () => void show());
  tray.on("mouse-enter", () => void refresh());

  app.once("will-quit", () => tray.destroy());
  void refresh();

  return { refresh: () => void refresh() };
}

async function probe(options: HostTrayOptions): Promise<{ readonly reading: HostReading }> {
  const server = options.link.server();
  const engine =
    server === undefined
      ? undefined
      : await first(server, "models.watch", {}).then(
          (view) => view.connected,
          () => undefined,
        );

  const reading = readHostStatus({
    ...options.process(),
    connected: options.link.snapshot().connected,
    engine,
  });

  return { reading };
}

function items(
  options: HostTrayOptions,
  reading: HostReading,
  headerIcon: NativeImage,
): MenuItemConstructorOptions[] {
  const state = options.link.snapshot();
  const chats = menuChats(state.rows, state.records, Date.now());
  const versions = [
    `Nyte ${app.getVersion()}`,
    ...(state.version === undefined ? [] : [`Nyte Server ${state.version}`]),
  ];

  return [
    {
      label: "Nyte Server",
      sublabel: STATUS_LABELS[reading.status],
      icon: headerIcon,
      click: () => options.openApp(),
    },
    ...reading.issues.map((issue): MenuItemConstructorOptions => ({
      label: ISSUE_LABELS[issue],
      enabled: false,
    })),
    ...(reading.status === "stopped" && options.start !== undefined
      ? [{ label: "Start Nyte Server", click: () => options.start?.() }]
      : []),
    ...(chats.listed.length === 0 ? [] : [{ type: "separator" } as const]),
    ...chats.listed.map((chat): MenuItemConstructorOptions => ({
      label: chat.title,
      sublabel: chat.detail,
      click: () => options.openChat(chat.id),
    })),
    ...(chats.more === 0
      ? []
      : [{ label: `${String(chats.more)} More…`, click: () => options.openApp() }]),
    { type: "separator" },
    {
      label: versions[0],
      sublabel: state.version === app.getVersion() ? "App and server" : versions[1],
      icon: nativeImage.createMenuSymbol("doc.on.doc"),
      toolTip: "Copy Versions",
      click: () =>
        void clipboard.writeText(
          [...versions, `macOS ${process.getSystemVersion()} (${process.arch})`].join("\n"),
        ),
    },
    { type: "separator" },
    {
      label: updateLabel(options.updateState(), options.staged()),
      click: () => options.checkForUpdates(),
    },
    {
      label: "Settings…",
      accelerator: "CommandOrControl+,",
      registerAccelerator: false,
      click: () => options.openSettings(),
    },
    { type: "separator" },
    {
      label: "Quit Nyte",
      accelerator: "CommandOrControl+Q",
      registerAccelerator: false,
      click: () => app.quit(),
    },
  ];
}

function badgedIcon(source: NativeImage, color: readonly [number, number, number]): NativeImage {
  const image = nativeImage.createEmpty();

  for (const scaleFactor of [1, 2]) {
    const size = HEADER_ICON_POINTS * scaleFactor;
    const pixels = source.resize({ width: size, height: size, quality: "best" }).toBitmap();
    const center = size * 0.84;
    const radius = size * 0.11;
    const gap = size * 0.05;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const distance = Math.hypot(x + 0.5 - center, y + 0.5 - center);
        const keep = 1 - Math.max(0, Math.min(1, radius + gap - distance + 0.5));
        const dot = Math.max(0, Math.min(1, radius - distance + 0.5));
        const at = (y * size + x) * 4;
        pixels[at] = Math.round((pixels[at] ?? 0) * keep + color[2] * dot);
        pixels[at + 1] = Math.round((pixels[at + 1] ?? 0) * keep + color[1] * dot);
        pixels[at + 2] = Math.round((pixels[at + 2] ?? 0) * keep + color[0] * dot);
        pixels[at + 3] = Math.round((pixels[at + 3] ?? 0) * keep + 255 * dot);
      }
    }

    image.addRepresentation({ scaleFactor, width: size, height: size, buffer: pixels });
  }

  return image;
}

function resourcePath(name: string): string {
  return app.isPackaged
    ? join(process.resourcesPath, name)
    : join(app.getAppPath(), "resources", name);
}
