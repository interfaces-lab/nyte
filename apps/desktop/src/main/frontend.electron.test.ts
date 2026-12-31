import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BrowserWindow, dialog } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { resetElectron } from "../../test/fake-electron.ts";
import { desktopFrontend, frontendMenu } from "./frontend.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
  vi.restoreAllMocks();
  resetElectron();
});

function setup() {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-frontend-")));
  const path = join(folder, "frontend.json");
  const index = join(folder, "index.html");
  const original = new BrowserWindow();
  const host = "http://127.0.0.1:3333";
  const bounds = { x: 10, y: 20, width: 900, height: 640 };
  const open = vi.fn(() => new BrowserWindow());
  const changed = vi.fn();
  const keep = vi.fn(async (act: () => Promise<boolean>) => act());

  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));
  writeFileSync(index, "Custom");
  Object.assign(original, { getNormalBounds: () => bounds });
  const trust = vi.fn(async () => ({ response: 0 }));
  const failed = vi.fn();

  const stub: Partial<Electron.Dialog> = dialog;

  Object.assign(stub, { showMessageBox: trust, showErrorBox: failed });
  cleanups.push(() => {
    delete stub.showMessageBox;
    delete stub.showErrorBox;
    delete stub.showOpenDialog;
  });
  const start = () => {
    const frontend = desktopFrontend({
      path,
      keep,
      changed,
      open,
      windows: () => (original.isDestroyed() ? [] : [original]),
      origin: () => host,
      proxies: () => [],
    });

    cleanups.push(() => frontend.stop());

    return frontend;
  };

  return { start, path, folder, index, original, host, bounds, open, changed, keep, trust, failed };
}

test("a trusted folder replaces the chat window on its host and persists until restored", async () => {
  const { start, folder, trust, original, open, host, bounds, changed } = setup();
  const frontend = start();

  await frontend.start();
  expect(frontend.session).toBeUndefined();
  await frontend.choose({ kind: "build", folder });
  expect(trust).toHaveBeenCalledWith(
    expect.objectContaining({
      defaultId: 1,
      cancelId: 1,
      detail: expect.stringContaining(folder),
    }),
  );
  expect(frontend.custom).toEqual({ kind: "build", folder });
  expect(frontend.session).toBeDefined();
  expect(open).toHaveBeenCalledWith(host, bounds);
  expect(original.isDestroyed()).toBe(true);
  expect(changed).toHaveBeenCalledOnce();
  const isolated = frontend.session;

  frontend.stop();
  const again = start();

  await again.start();
  expect(again.custom).toEqual({ kind: "build", folder });
  expect(again.session).toBe(isolated);
  expect(trust).toHaveBeenCalledOnce();
  await again.restore();
  expect(again.session).toBeUndefined();
  expect(again.custom).toBeUndefined();
  const restored = start();

  await restored.start();
  expect(restored.custom).toBeUndefined();
});

test("declining trust or keeping unsaved changes leaves the running and saved frontend alone", async () => {
  const { start, folder, trust, keep, original, open, path } = setup();
  const frontend = start();

  trust.mockResolvedValueOnce({ response: 1 });
  await frontend.choose({ kind: "build", folder });
  expect(keep).not.toHaveBeenCalled();
  keep.mockResolvedValueOnce(false);
  await frontend.choose({ kind: "build", folder });
  expect(frontend.custom).toBeUndefined();
  expect(original.isDestroyed()).toBe(false);
  expect(open).not.toHaveBeenCalled();
  expect(() => realpathSync(path)).toThrow("ENOENT");
});

test("a build must contain its entry point, including when Nyte reopens it", async () => {
  const { start, folder, path, index, failed, trust } = setup();
  const frontend = start();

  rmSync(index);
  symlinkSync(import.meta.filename, index);
  await expect(frontend.choose({ kind: "build", folder })).rejects.toThrow("index.html");
  expect(trust).not.toHaveBeenCalled();
  writeFileSync(path, JSON.stringify({ kind: "build", folder }));
  await frontend.start();
  expect(frontend.custom).toBeUndefined();
  expect(failed).toHaveBeenCalledOnce();
  writeFileSync(path, "{");
  const broken = start();

  await broken.start();
  expect(broken.session).toBeUndefined();
  expect(failed).toHaveBeenCalledTimes(2);
});

test("the native picker opens a build and can restore Nyte without a working renderer", async () => {
  const { start, folder, changed } = setup();
  const frontend = start();
  const menu = frontendMenu(frontend);
  const picked = vi.fn(async () => ({ canceled: false, filePaths: [folder] }));
  const switched = Promise.withResolvers<void>();
  const restored = Promise.withResolvers<void>();

  Object.assign(dialog, { showOpenDialog: picked });
  changed.mockImplementationOnce(switched.resolve).mockImplementationOnce(restored.resolve);
  menu.choose();
  await switched.promise;
  expect(picked).toHaveBeenCalledWith(expect.objectContaining({ properties: ["openDirectory"] }));
  expect(menu.active()).toBe(true);
  menu.restore();
  await restored.promise;
  expect(menu.active()).toBe(false);
  expect(changed).toHaveBeenCalledTimes(2);
});
