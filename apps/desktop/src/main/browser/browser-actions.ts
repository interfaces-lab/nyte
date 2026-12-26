import { app, clipboard, dialog, Menu } from "electron";
import type { BrowserWindow, Session, WebContents } from "electron";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  BrowserAction,
  BrowserBridge,
  BrowserExcerpt,
  BrowserMenuAction,
} from "../../shared/browser-contract.ts";
import type { BrowserOwner } from "../../shared/browser-agent.ts";
import { chatImage } from "./browser-design.ts";
import { capturePageRetrying } from "./browser-runtime.ts";

export async function showBrowserMenu({
  window,
  hasPage,
  hasConsole,
  owner,
  input: { bookmarksVisible, historyVisible, x, y },
}: {
  readonly window: BrowserWindow | undefined;
  readonly hasPage: boolean;
  readonly hasConsole: boolean;
  readonly owner: BrowserOwner;
  readonly input: Parameters<BrowserBridge["menu"]>[0];
}): Promise<BrowserMenuAction | undefined> {
  if (window === undefined || window.isDestroyed()) return undefined;

  const action = await new Promise<BrowserMenuAction | undefined>((resolve) => {
    const item = (label: string, action: BrowserMenuAction, enabled = true) => ({
      label,
      enabled,
      click: () => resolve(action),
    });

    const menu = Menu.buildFromTemplate([
      item("Add Screenshot to Chat", "chat-screenshot", hasPage),
      item("Add Console Logs to Chat", "chat-console", hasConsole),
      { type: "separator" },
      item("Save Screenshot…", "screenshot", hasPage),
      { type: "separator" },
      item("Hard Reload", "hard-reload", hasPage),
      item("Copy Current URL", "copy-url", hasPage),
      { type: "separator" },
      {
        ...item("Show Bookmark Bar", "toggle-bookmarks"),
        type: "checkbox",
        checked: bookmarksVisible,
      },
      {
        ...item("Show Visit History", "toggle-history"),
        type: "checkbox",
        checked: historyVisible,
        accelerator: process.platform === "darwin" ? "Command+Y" : "Control+H",
        registerAccelerator: false,
      },
      { type: "separator" },
      item("Close All Browser Tabs", "close-tabs"),
      { type: "separator" },
      item("Clear Browsing History…", "clear-history"),
      item("Clear Cookies…", "clear-cookies"),
      item("Clear Cache…", "clear-cache"),
    ]);

    menu.popup({ window, x, y, callback: () => resolve(undefined) });
  });

  if (action === "clear-history" || action === "clear-cookies" || action === "clear-cache") {
    const scope = owner.kind === "home" ? "Home" : "this folder";

    const labels = {
      "clear-history": { message: `Clear browsing history for ${scope}?`, detail: "" },
      "clear-cookies": {
        message: "Clear cookies?",
        detail: "Every Browser tab shares them, so this may sign you out of websites everywhere.",
      },
      "clear-cache": { message: "Clear the browser cache?", detail: "" },
    };

    const choice = labels[action];

    const result = await dialog.showMessageBox(window, {
      type: "question",
      message: choice.message,
      detail: choice.detail,
      buttons: ["Cancel", "Clear"],
      defaultId: 0,
      cancelId: 0,
      noLink: true,
    });

    if (result.response !== 1) return undefined;
  }

  return action;
}

const CONSOLE_CHARS = 16_000;

const WHOLE_PAGE = "html";

const VIEW = "[scrollX, scrollY, innerWidth, innerHeight].map(Math.round)";

const ISOLATED_WORLD = 999;

export async function browserExcerpt(
  contents: WebContents,
  part: "page" | "console",
  consoleLines: readonly string[],
): Promise<BrowserExcerpt> {
  const source = { kind: "browser", url: contents.getURL(), selector: WHOLE_PAGE, part } as const;

  if (part === "console") {
    const text = consoleLines.join("\n");

    return { source, text: text.slice(-CONSOLE_CHARS), image: undefined };
  }
  const image = chatImage(await capturePageRetrying(contents));

  if (image === undefined) throw new Error("The page has no image to capture");
  const view: readonly number[] = await contents.executeJavaScriptInIsolatedWorld(ISOLATED_WORLD, [
    { code: VIEW },
  ]);
  const [x = 0, y = 0, width = 0, height = 0] = view;

  return {
    source: { ...source, region: { x, y, width, height } },
    text: contents.getTitle(),
    image,
  };
}

async function saveBrowserScreenshot({
  contents,
  window,
}: {
  readonly contents: WebContents;
  readonly window: BrowserWindow | undefined;
}): Promise<void> {
  const image = await contents.capturePage();

  if (image.isEmpty()) throw new Error("The page has no image to capture");

  if (window === undefined || window.isDestroyed()) return;

  const result = await dialog.showSaveDialog(window, {
    title: "Save Browser Screenshot",
    defaultPath: join(app.getPath("pictures"), "Nyte Screenshot.png"),
    filters: [{ name: "PNG image", extensions: ["png"] }],
  });

  if (!result.canceled && result.filePath !== undefined) {
    await writeFile(result.filePath, image.toPNG());
  }
}

export async function performBrowserAction({
  action,
  contents,
  guest,
  window,
}: {
  readonly action: Exclude<BrowserAction, "clear-history">;
  readonly contents: WebContents | undefined;
  readonly guest: Session;
  readonly window: BrowserWindow | undefined;
}): Promise<void> {
  if (action === "clear-cookies") {
    await guest.clearStorageData({ storages: ["cookies"] });

    return;
  }

  if (action === "clear-cache") {
    await guest.clearCache();

    return;
  }

  if (contents === undefined || contents.isDestroyed()) {
    throw new Error("This browser tab is closed");
  }

  switch (action) {
    case "copy-url":
      await clipboard.writeText(contents.getURL());

      return;
    case "screenshot":
      await saveBrowserScreenshot({ contents, window });

      return;
    default: {
      const _exhaustive: never = action;

      return _exhaustive;
    }
  }
}
