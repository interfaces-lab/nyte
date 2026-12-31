import { once } from "node:events";
import { mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { rename, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { RequestListener } from "node:http";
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

async function serve(answer: RequestListener) {
  const server = createServer(answer);

  server.listen(0, "127.0.0.1");
  cleanups.push(() => {
    server.closeAllConnections();
    server.close();
  });
  await once(server, "listening");
  const address = server.address();

  if (address === null || typeof address === "string") throw new Error("Expected a TCP server");

  return { url: `http://127.0.0.1:${String(address.port)}`, port: address.port };
}

test("a replacement index reloads the active build in place after keeping unsaved text", async () => {
  const { start, folder, path, index, original, keep, open } = setup();
  const frontend = start();
  const reloaded = Promise.withResolvers<void>();
  const reloadIgnoringCache = vi.fn(() => reloaded.resolve());

  Object.assign(original.webContents, { reloadIgnoringCache });
  writeFileSync(path, JSON.stringify({ kind: "build", folder }));
  await frontend.start();
  const next = join(folder, "next.html");

  await writeFile(next, "The new version");
  await rename(next, index);
  await reloaded.promise;
  expect(keep).toHaveBeenCalledOnce();
  expect(reloadIgnoringCache).toHaveBeenCalledOnce();
  expect(open).not.toHaveBeenCalled();
  expect(original.isDestroyed()).toBe(false);
});

test("a development server must serve HTML on loopback and be trusted on each launch", async () => {
  const { start, folder, trust, failed } = setup();
  const frontend = start();
  const { url, port } = await serve((_request, response) => {
    response.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end("<main>Dev</main>");
  });

  await frontend.choose({ kind: "build", folder });
  const first = frontend.session;

  await frontend.choose({ kind: "server", url: `${url}/` });
  expect(frontend.session).not.toBe(first);
  expect(frontend.current).toEqual({ kind: "server", url });
  expect(frontend.custom).toMatchObject({ kind: "server", port });
  expect(trust).toHaveBeenCalledTimes(2);
  frontend.stop();
  const again = start();

  trust.mockResolvedValueOnce({ response: 1 });
  await again.start();
  expect(trust).toHaveBeenCalledTimes(3);
  expect(again.current).toEqual({ kind: "default" });
  expect(failed).not.toHaveBeenCalled();
});

test("invalid addresses and non-HTML responses leave the current frontend in place", async () => {
  const { start, folder, trust } = setup();
  const frontend = start();
  let redirect = false;
  const { url } = await serve((_request, response) => {
    if (redirect) response.writeHead(302, { Location: "/" }).end();
    else response.writeHead(200, { "Content-Type": "application/json" }).end("{}");
  });

  await frontend.choose({ kind: "build", folder });
  for (const invalid of [
    "file:///tmp",
    "http://example.com",
    "http://localhost:0",
    "http://user@localhost",
    `${url}/path`,
    `${url}?q`,
    `${url}#hash`,
  ]) {
    await expect(frontend.choose({ kind: "server", url: invalid })).rejects.toThrow("local HTTP");
  }
  await expect(frontend.choose({ kind: "server", url })).rejects.toThrow("HTML");
  redirect = true;
  await expect(frontend.choose({ kind: "server", url })).rejects.toThrow("HTML");
  expect(trust).toHaveBeenCalledOnce();
  expect(frontend.current).toEqual({ kind: "build", folder });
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

  writeFileSync(index, "");
  await expect(frontend.choose({ kind: "build", folder })).rejects.toThrow("index.html");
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
