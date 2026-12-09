import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { basename, join, resolve } from "node:path";
import { app, BrowserWindow, dialog, ipcMain, Menu, MessageChannelMain } from "electron";
import WebSocket from "ws";
import { deviceSettings, deviceSettingsPath } from "../main/device-settings.ts";
import { localFonts } from "../main/native/fonts.ts";
import { macOSWindowChrome, windowBackgroundColor } from "../main/window-chrome.ts";
import { servePort } from "../shared/host-port.ts";
import type { DialSocket } from "../shared/host-port.ts";
import { CODE_PORT_CHANNEL } from "./port-channel.ts";
import { CODE_SETTINGS_CHANNEL } from "./settings-channel.ts";

const home = process.env["NYTE_HOME"] ?? join(homedir(), ".nyte");
const socketPath = join(home, "server", "nyte.sock");

const folder = resolve(
  process.argv.find((argument) => argument.startsWith("--folder="))?.slice("--folder=".length) ??
    process.env["INIT_CWD"] ??
    process.cwd(),
);

const unixSocket: DialSocket = (path) => {
  const socket = new WebSocket(`ws+unix://${socketPath}:${path}`);

  socket.on("error", () => undefined);

  return socket;
};

function openWindow(): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 720,
    minHeight: 520,
    title: `Nyte Code — ${basename(folder)}`,
    backgroundColor: windowBackgroundColor(),
    ...(process.platform === "darwin" ? macOSWindowChrome() : {}),
    webPreferences: {
      preload: join(import.meta.dirname, "../preload/code.js"),
      sandbox: true,
      contextIsolation: true,
    },
  });

  if (process.env["ELECTRON_RENDERER_URL"] === undefined) {
    void window.loadFile(join(import.meta.dirname, "../renderer/code.html"), {
      query: { folder, home },
    });
  } else {
    void window.loadURL(
      `${process.env["ELECTRON_RENDERER_URL"]}/code.html?${new URLSearchParams({ folder, home })}`,
    );
  }
}

const device = deviceSettings(deviceSettingsPath(app.getPath("appData")));

ipcMain.handle(CODE_SETTINGS_CHANNEL.read, () => device.read());
ipcMain.handle(CODE_SETTINGS_CHANNEL.write, (_event, key: unknown, value: unknown) => {
  if (typeof key !== "string") throw new TypeError("A device setting is named by a string");

  return device.write(key, value);
});
ipcMain.handle(CODE_SETTINGS_CHANNEL.fonts, () => localFonts());

ipcMain.on(CODE_PORT_CHANNEL, (event) => {
  const { port1, port2 } = new MessageChannelMain();

  servePort(
    {
      open({ message, closed }) {
        port1.on("message", (sent) => message(sent.data));
        port1.once("close", closed);
        port1.start();
      },
      post: (message) => port1.postMessage(message),
      close: () => port1.close(),
    },
    unixSocket,
  );
  event.sender.postMessage(CODE_PORT_CHANNEL, null, [port2]);
});

void app.whenReady().then(() => {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      { role: "appMenu" },
      { role: "editMenu" },
      { role: "viewMenu" },
      { role: "windowMenu" },
    ]),
  );
  const nyte =
    process.env["NYTE_EXECUTABLE"] ??
    (app.isPackaged ? "nyte" : resolve(import.meta.dirname, "../../../../server/nyte"));

  execFile(nyte, ["server", "start", "--home", home], (error, _stdout, stderr) => {
    if (error === null) return;
    dialog.showErrorBox(
      "Nyte Code couldn't start the Nyte server",
      `${nyte} server start --home ${home}\n\n${stderr.trim() || error.message}`,
    );
  });
  device.watch((record) => {
    for (const window of BrowserWindow.getAllWindows()) {
      window.webContents.send(CODE_SETTINGS_CHANNEL.changed, record);
    }
  });
  openWindow();
});

app.on("window-all-closed", () => app.quit());
