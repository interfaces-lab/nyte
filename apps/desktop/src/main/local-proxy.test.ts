import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, request } from "node:http";
import type { IncomingHttpHeaders, Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { SPLASH_MARKUP } from "../shared/splash.ts";
import { installProxyCredential, startLocalProxy as start } from "./local-proxy.ts";
import type { LocalProxySettings, ServerPlace } from "./local-proxy.ts";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();

    await fn?.();
  }
});

const NO_UI = { bundled: { kind: "bundle", folder: "/nowhere" } } as const;

const startLocalProxy = (options: ServerPlace & Partial<LocalProxySettings>) =>
  start({ renderers: NO_UI, ...options });

function readPort(server: Server): number {
  const address = server.address();

  return typeof address === "object" && address !== null ? address.port : 0;
}

async function stallingRenderer() {
  const asked = Promise.withResolvers<void>();
  const letGo = Promise.withResolvers<void>();
  const stalled = createServer((req) => {
    req.socket.once("close", () => letGo.resolve());
    asked.resolve();
  });

  await new Promise<void>((resolve) => stalled.listen(0, "127.0.0.1", resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        stalled.closeAllConnections();
        stalled.close(() => resolve());
      }),
  );

  return {
    asked: asked.promise,
    letGo: letGo.promise,
    renderers: { bundled: { kind: "server" as const, port: readPort(stalled) } },
  };
}

interface MockUpstream {
  readonly dir: string;
  readonly socketPath: string;
  lastOrigin(): string | undefined;
  lastCookie(): string | undefined;
  lastCredential(): string | string[] | undefined;
}

async function startMockUpstream(): Promise<MockUpstream> {
  const dir = mkdtempSync(join(tmpdir(), "nyte-proxy-"));
  const socketPath = join(dir, "nyte.sock");

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  let seenOrigin: string | undefined = "sentinel";
  let seenCookie: string | undefined = "sentinel";

  let seenCredential: string | string[] | undefined = "sentinel";

  const unixServer = createServer((req, res) => {
    seenOrigin = req.headers.origin;
    seenCookie = req.headers.cookie;
    seenCredential = req.headers["x-nyte-shell-token"];
    res.setHeader("Content-Type", "text/plain");
    res.end(`ok:${req.url ?? ""}`);
  });
  const wss = new WebSocketServer({ noServer: true });

  unixServer.on("upgrade", (req, socket, head) => {
    seenOrigin = req.headers.origin;
    seenCookie = req.headers.cookie;
    seenCredential = req.headers["x-nyte-shell-token"];
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.on("message", (data) => {
        const text = Buffer.isBuffer(data) ? data.toString("utf8") : "";

        ws.send(`echo:${text}`);
      });
    });
  });

  await new Promise<void>((resolve) => unixServer.listen(socketPath, resolve));
  cleanups.push(
    () =>
      new Promise<void>((resolve) => {
        wss.close();
        unixServer.close(() => resolve());
      }),
  );

  return {
    dir,
    socketPath,
    lastOrigin: () => seenOrigin,
    lastCookie: () => seenCookie,
    lastCredential: () => seenCredential,
  };
}

function wsUpgradeStatus(wsUrl: string, headers: Record<string, string>): Promise<number> {
  return new Promise<number>((resolve, reject) => {
    const ws = new WebSocket(wsUrl, { headers });

    ws.once("unexpected-response", (_req, res) => {
      res.resume();
      ws.terminate();
      resolve(res.statusCode ?? 0);
    });
    ws.once("open", () => {
      ws.close();
      resolve(101);
    });
    ws.once("error", reject);
  });
}

describe("installProxyCredential", () => {
  it("scopes the credential to HTTP and WebSocket requests for the exact proxy origin", () => {
    const origin = "http://127.0.0.1:12345";
    const wsOrigin = "ws://127.0.0.1:12345";
    const token = "dummy-token";
    type Listener = (
      details: Electron.OnBeforeSendHeadersListenerDetails,
      callback: (response: Electron.BeforeSendResponse) => void,
    ) => void;
    let onSend: Listener | undefined;
    installProxyCredential(
      {
        onBeforeSendHeaders: (listener) => {
          if (typeof listener === "function") onSend = listener;
        },
      },
      () => [{ origin, token }],
    );

    expect(onSend).toBeDefined();

    const headersFor = (url: string, initiatorOrigin?: string) => {
      let headers: Electron.BeforeSendResponse["requestHeaders"];
      onSend?.(
        {
          id: 1,
          method: "GET",
          resourceType: "other",
          referrer: "",
          timestamp: 0,
          url,
          initiatorOrigin,
          requestHeaders: { Accept: "*/*", "X-Nyte-Shell-Token": "old" },
        },
        (result) => {
          headers = result.requestHeaders;
        },
      );
      return headers;
    };

    expect(headersFor(`${origin}/`)).toEqual({ Accept: "*/*", "x-nyte-shell-token": token });
    expect(headersFor(`${wsOrigin}/api/control`, origin)).toEqual({
      Accept: "*/*",
      "x-nyte-shell-token": token,
    });
    expect(headersFor("http://127.0.0.1:54321/image", origin)).toEqual({ Accept: "*/*" });
    expect(headersFor("ws://127.0.0.1:54321/api/control", origin)).toEqual({ Accept: "*/*" });
    expect(headersFor("https://127.0.0.1:12345/image", origin)).toEqual({ Accept: "*/*" });
    expect(headersFor(`${origin}/api/help`, "http://127.0.0.1:54321")).toEqual({ Accept: "*/*" });
  });
});

describe("startLocalProxy", () => {
  it("serves the chosen build only to its session and keeps the API on the same host", async () => {
    const upstream = await startMockUpstream();
    const bundled = { kind: "bundle", folder: upstream.dir } as const;
    const folder = join(realpathSync(upstream.dir), "build");

    mkdirSync(join(folder, "assets"), { recursive: true });
    writeFileSync(join(upstream.dir, "index.html"), "Nyte");
    writeFileSync(join(folder, "index.html"), "Custom");
    writeFileSync(join(folder, "assets", "main file.js"), "export {}");
    symlinkSync(join(upstream.dir, "index.html"), join(folder, "outside.html"));
    let selected: LocalProxySettings["renderers"]["custom"];
    const renderers: LocalProxySettings["renderers"] = {
      bundled,
      get custom() {
        return selected;
      },
    };
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath, renderers });

    cleanups.push(() => proxy.close());
    const read = (path: string, token = proxy.customToken) =>
      fetch(proxy.origin + path, { headers: { "x-nyte-shell-token": token } });

    expect((await read("/")).status).toBe(403);
    selected = { kind: "build", folder };
    expect(await (await read("/", proxy.token)).text()).toBe("Nyte");
    expect(await (await read("/")).text()).toBe("Custom");
    expect(await (await read("/chats/one")).text()).toBe("Custom");
    const asset = await read("/assets/main%20file.js");

    expect(asset.headers.get("cache-control")).toBe("no-store");
    expect(asset.headers.get("content-type")).toContain("javascript");
    expect(await asset.text()).toBe("export {}");
    for (const path of ["/outside.html", "/..%2findex.html", "/bad%zz", "/assets/missing.js"]) {
      expect((await read(path)).status, path).toBe(404);
    }
    expect(await (await read("/api/help")).text()).toBe("ok:/api/help");
    expect(upstream.lastCredential()).toBeUndefined();
    expect(
      await wsUpgradeStatus(`${proxy.origin.replace("http", "ws")}/api/control`, {
        origin: proxy.origin,
        "x-nyte-shell-token": proxy.customToken,
      }),
    ).toBe(101);
    rmSync(join(folder, "index.html"));
    const missing = await read("/");

    expect(missing.status).toBe(503);
    expect(await missing.text()).toContain("Restore Default Frontend");
    writeFileSync(join(folder, "index.html"), "Rebuilt");
    expect(await (await read("/")).text()).toBe("Rebuilt");
    selected = undefined;
    expect((await read("/api/help")).status).toBe(403);
    expect(await (await read("/", proxy.token)).text()).toBe("Nyte");
  });

  it("gates HTTP with the shell credential and never forwards it upstream", async () => {
    const upstream = await startMockUpstream();
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath });

    cleanups.push(() => proxy.close());

    expect((await fetch(`${proxy.origin}/api/help`)).status).toBe(403);
    expect(
      (await fetch(`${proxy.origin}/api/help`, { headers: { "x-nyte-shell-token": "wrong" } }))
        .status,
    ).toBe(403);

    const oldEntry = await fetch(`${proxy.origin}/?shell_token=${proxy.token}`, {
      headers: { cookie: `nyte_shell=${proxy.token}` },
      redirect: "manual",
    });

    expect(oldEntry.status).toBe(403);
    expect(oldEntry.headers.has("set-cookie")).toBe(false);

    const credential = { "x-nyte-shell-token": proxy.token };

    const cross = await fetch(`${proxy.origin}/api/help`, {
      headers: { ...credential, origin: "https://evil.example" },
    });

    expect(cross.status).toBe(403);

    const ok = await fetch(`${proxy.origin}/api/help`, {
      headers: { ...credential, origin: proxy.origin, cookie: "other=value" },
    });

    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("ok:/api/help");
    expect(upstream.lastOrigin()).toBeUndefined();
    expect(upstream.lastCookie()).toBeUndefined();
    expect(upstream.lastCredential()).toBeUndefined();
  });

  it("shows the starting page while the development renderer doesn't answer", async () => {
    const gone = createServer();

    await new Promise<void>((resolve) => gone.listen(0, "127.0.0.1", resolve));
    const port = readPort(gone);

    await new Promise<void>((resolve) => gone.close(() => resolve()));
    const away = await startLocalProxy({
      socketPath: "/nowhere.sock",
      renderers: { bundled: { kind: "server", port } },
    });

    cleanups.push(() => away.close());

    const starting = await fetch(`${away.origin}/`, {
      headers: { "x-nyte-shell-token": away.token, "sec-fetch-dest": "document" },
    });

    expect(starting.status).toBe(503);
    const page = await starting.text();

    expect(page).toContain(SPLASH_MARKUP);
    expect(page).toContain("location.reload()");

    const asset = await fetch(`${away.origin}/assets/app.js`, {
      headers: { "x-nyte-shell-token": away.token },
    });

    expect(asset.status).toBe(502);
  });

  it("shows the starting page when the development renderer never answers, and lets go of the request", async () => {
    const stalled = await stallingRenderer();
    const proxy = await startLocalProxy({
      socketPath: "/nowhere.sock",
      renderers: stalled.renderers,
      pageWaitMs: 50,
    });

    cleanups.push(() => proxy.close());

    const page = await fetch(`${proxy.origin}/`, {
      headers: { "x-nyte-shell-token": proxy.token, "sec-fetch-dest": "document" },
      signal: AbortSignal.timeout(2000),
    });

    expect(page.status).toBe(503);
    expect(await page.text()).toContain(SPLASH_MARKUP);
    await stalled.letGo;
  });

  it("offers native recovery when a custom server stalls and keeps the bundled UI available", async () => {
    const upstream = await startMockUpstream();
    const stalled = await stallingRenderer();
    const bundled = { kind: "bundle", folder: upstream.dir } as const;

    writeFileSync(join(upstream.dir, "settings.html"), "Settings");
    const proxy = await startLocalProxy({
      socketPath: upstream.socketPath,
      renderers: { bundled, custom: stalled.renderers.bundled },
      pageWaitMs: 50,
    });

    cleanups.push(() => proxy.close());
    const headers = { "x-nyte-shell-token": proxy.customToken };
    const page = await fetch(`${proxy.origin}/`, {
      headers: { ...headers, "sec-fetch-dest": "document" },
      signal: AbortSignal.timeout(2000),
    });

    expect(page.status).toBe(503);
    expect(await page.text()).toContain("Restore Default Frontend");
    await stalled.letGo;
    const settings = await fetch(`${proxy.origin}/settings.html`, {
      headers: { "x-nyte-shell-token": proxy.token },
    });

    expect(await settings.text()).toBe("Settings");
    expect(await (await fetch(`${proxy.origin}/api/help`, { headers })).text()).toBe(
      "ok:/api/help",
    );
  });

  it("lets go of a request when the page stops asking", async () => {
    const stalled = await stallingRenderer();
    const proxy = await startLocalProxy({
      socketPath: "/nowhere.sock",
      renderers: stalled.renderers,
    });

    cleanups.push(() => proxy.close());

    const stop = new AbortController();
    const poll = fetch(`${proxy.origin}/`, {
      headers: { "x-nyte-shell-token": proxy.token },
      signal: stop.signal,
    });

    await stalled.asked;
    stop.abort();
    await expect(poll).rejects.toThrow();
    await stalled.letGo;
  });

  it("cuts off a response the server stops sending, whether or not its length was given", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nyte-proxy-"));
    const socketPath = join(dir, "nyte.sock");
    const server = createServer((req, res) => {
      res.writeHead(200, req.url === "/api/sized" ? { "Content-Length": "1000" } : {});
      res.write("half", () => res.destroy());
    });

    await new Promise<void>((resolve) => server.listen(socketPath, resolve));
    cleanups.push(
      () => rmSync(dir, { recursive: true, force: true }),
      () => new Promise<void>((resolve) => server.close(() => resolve())),
    );
    const proxy = await startLocalProxy({ socketPath });

    cleanups.push(() => proxy.close());

    for (const path of ["/api/sized", "/api/chunked"]) {
      const response = await fetch(proxy.origin + path, {
        headers: { "x-nyte-shell-token": proxy.token },
        signal: AbortSignal.timeout(2000),
      });

      await expect(response.text()).rejects.toThrow("terminated");
    }
  });

  it("serves pages from the app's own folder and sends only /api to the server", async () => {
    const upstream = await startMockUpstream();
    const folder = join(upstream.dir, "ui");

    mkdirSync(join(folder, "assets"), { recursive: true });
    writeFileSync(join(folder, "index.html"), "<!doctype html>index");
    writeFileSync(join(folder, "code.html"), "<!doctype html>code");
    writeFileSync(join(folder, "assets", "app-a1b2c3d4.js"), "export {};");
    writeFileSync(join(folder, "assets", "app-a1b2c3d4.wasm"), "wasm");
    writeFileSync(join(upstream.dir, "secret.html"), "secret");

    const proxy = await startLocalProxy({
      socketPath: upstream.socketPath,
      renderers: { bundled: { kind: "bundle", folder } },
    });

    cleanups.push(() => proxy.close());

    const ask = (
      path: string,
      method = "GET",
      credential = proxy.token,
    ): Promise<{ status: number; headers: IncomingHttpHeaders; body: string }> =>
      new Promise((resolve, reject) => {
        const sent = request(
          {
            host: "127.0.0.1",
            port: new URL(proxy.origin).port,
            path,
            method,
            headers: { "x-nyte-shell-token": credential },
          },
          (res) => {
            let body = "";

            res.setEncoding("utf8");
            res.on("data", (chunk: string) => (body += chunk));
            res.on("end", () =>
              resolve({ status: res.statusCode ?? 0, headers: res.headers, body }),
            );
          },
        );

        sent.once("error", reject);
        sent.end();
      });

    const HTML = "text/html; charset=utf-8";
    const FOREVER = "public, max-age=31536000, immutable";

    for (const [path, type, cache, body] of [
      ["/", HTML, "no-cache", "<!doctype html>index"],
      ["/index.html", HTML, "no-cache", "<!doctype html>index"],
      ["/chats/abc?x=1", HTML, "no-cache", "<!doctype html>index"],
      ["/code.html?folder=%2Frepo", HTML, "no-cache", "<!doctype html>code"],
      ["/assets/app-a1b2c3d4.js", "text/javascript; charset=utf-8", FOREVER, "export {};"],
      ["/assets/app-a1b2c3d4.wasm", "application/wasm", FOREVER, "wasm"],
    ] as const) {
      const { headers, ...answer } = await ask(path);

      expect(answer, path).toEqual({ status: 200, body });
      expect(headers, path).toMatchObject({
        "content-type": type,
        "cache-control": cache,
        "x-content-type-options": "nosniff",
      });
      expect(await ask(path, "HEAD"), path).toMatchObject({
        status: 200,
        body: "",
        headers: { "content-length": String(body.length) },
      });
    }

    for (const path of [
      "/assets/gone.js",
      "/assets",
      "/nope.js",
      "/../secret.html",
      "/..%2fsecret.html",
      "/assets/..%2f..%2fsecret.html",
    ]) {
      const answer = await ask(path);

      expect(answer.body, path).not.toContain("secret");
      if (path !== "/assets") expect(answer.status, path).toBe(404);
    }

    expect((await ask("/", "GET", "wrong")).status).toBe(403);
    expect(upstream.lastCredential()).toBe("sentinel");
    expect((await ask("/api/files?path=a")).body).toBe("ok:/api/files?path=a");
    expect((await ask("/api")).body).toBe("ok:/api");
    expect(
      await wsUpgradeStatus(`${proxy.origin.replace("http", "ws")}/`, {
        "x-nyte-shell-token": proxy.token,
        origin: proxy.origin,
      }),
    ).toBe(403);
  });

  it("holds a page's socket while the server restarts, and lets it go when none comes back", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nyte-proxy-"));
    const socketPath = join(dir, "nyte.sock");
    const proxy = await startLocalProxy({ socketPath, serverWaitMs: 2000 });
    const away = await startLocalProxy({ socketPath: join(dir, "gone"), serverWaitMs: 100 });

    cleanups.push(
      () => rmSync(dir, { recursive: true, force: true }),
      () => proxy.close(),
      () => away.close(),
    );

    const connect = ({ origin, token }: typeof proxy): WebSocket =>
      new WebSocket(`${origin.replace("http", "ws")}/api/control`, {
        headers: { origin, "x-nyte-shell-token": token },
      });
    const held = connect(proxy);
    const opened = new Promise<void>((resolve, reject) => {
      held.once("open", resolve);
      held.once("error", reject);
    });

    await new Promise<void>((resolve) => connect(away).once("error", () => resolve()));
    const back = createServer();
    const wss = new WebSocketServer({ server: back });

    await new Promise<void>((resolve) => back.listen(socketPath, resolve));
    cleanups.push(() => {
      held.terminate();
      wss.close();
      back.close();
    });

    await opened;
  });

  it("requires exact Origin, Host, and shell credential on WebSocket upgrade", async () => {
    const upstream = await startMockUpstream();
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath });

    cleanups.push(() => proxy.close());

    const credential = { "x-nyte-shell-token": proxy.token };
    const wsUrl = `${proxy.origin.replace("http://", "ws://")}/api/control`;

    expect(await wsUpgradeStatus(wsUrl, credential)).toBe(403);
    expect(await wsUpgradeStatus(wsUrl, { ...credential, origin: "https://evil.example" })).toBe(
      403,
    );
    expect(await wsUpgradeStatus(wsUrl, { origin: proxy.origin })).toBe(403);
    expect(
      await wsUpgradeStatus(wsUrl, { ...credential, origin: proxy.origin, host: "evil.example" }),
    ).toBe(403);

    const reply = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, {
        headers: { ...credential, origin: proxy.origin, cookie: "other=value" },
      });

      ws.once("error", reject);
      ws.once("open", () => ws.send("ping"));
      ws.once("message", (data) => {
        ws.close();
        resolve(Buffer.isBuffer(data) ? data.toString("utf8") : "");
      });
    });

    expect(reply).toBe("echo:ping");
    expect(upstream.lastOrigin()).toBeUndefined();
    expect(upstream.lastCookie()).toBeUndefined();
    expect(upstream.lastCredential()).toBeUndefined();
  });

  it("sends everything outside /api to the renderer server, sockets included", async () => {
    const upstream = await startMockUpstream();
    const renderer = createServer((req, res) => res.end(`vite:${req.url ?? ""}`));
    const wss = new WebSocketServer({ server: renderer });

    wss.on("connection", (ws) => ws.send("vite-hmr"));
    await new Promise<void>((resolve) => renderer.listen(0, "127.0.0.1", resolve));
    cleanups.push(
      () => new Promise<void>((resolve) => renderer.close(() => resolve())),
      () => wss.close(),
    );

    const proxy = await startLocalProxy({
      socketPath: upstream.socketPath,
      renderers: { bundled: { kind: "server", port: readPort(renderer) } },
    });

    cleanups.push(() => proxy.close());

    const credential = { "x-nyte-shell-token": proxy.token };

    expect(await (await fetch(`${proxy.origin}/main.tsx`, { headers: credential })).text()).toBe(
      "vite:/main.tsx",
    );
    expect(await (await fetch(`${proxy.origin}/api/help`, { headers: credential })).text()).toBe(
      "ok:/api/help",
    );

    const hmr = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(`${proxy.origin.replace("http://", "ws://")}/?token=t`, {
        headers: { ...credential, origin: proxy.origin },
      });

      ws.once("error", reject);
      ws.once("message", (data) => {
        ws.close();
        resolve(Buffer.isBuffer(data) ? data.toString("utf8") : "");
      });
    });

    expect(hmr).toBe("vite-hmr");
  });

  it("listens on the port it kept, so the page's origin and storage outlive a relaunch", async () => {
    const upstream = await startMockUpstream();
    const portFile = join(upstream.dir, "window-port");

    const first = await startLocalProxy({ socketPath: upstream.socketPath, portFile });
    await first.close();
    const second = await startLocalProxy({ socketPath: upstream.socketPath, portFile });

    cleanups.push(() => second.close());

    expect(second.origin).toBe(first.origin);
    expect(readFileSync(portFile, "utf8").trim()).toBe(new URL(first.origin).port);
  });

  it("moves to another port when something else holds the kept one, and keeps that", async () => {
    const upstream = await startMockUpstream();
    const portFile = join(upstream.dir, "window-port");
    const squatter = createServer();

    await new Promise<void>((resolve) => squatter.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => squatter.close(() => resolve())));
    const taken = readPort(squatter);
    writeFileSync(portFile, `${String(taken)}\n`);

    const proxy = await startLocalProxy({ socketPath: upstream.socketPath, portFile });

    cleanups.push(() => proxy.close());

    const port = Number(new URL(proxy.origin).port);

    expect(port).not.toBe(taken);
    expect(port).toBeGreaterThanOrEqual(20_000);
    expect(port).toBeLessThan(40_000);
    expect(readFileSync(portFile, "utf8").trim()).toBe(String(port));
  });

  it("keeps the kept port when it can only listen on a port the OS picked", async () => {
    const upstream = await startMockUpstream();
    const portFile = join(upstream.dir, "window-port");
    const squatter = createServer();

    await new Promise<void>((resolve) => squatter.listen(0, "127.0.0.1", resolve));
    cleanups.push(() => new Promise<void>((resolve) => squatter.close(() => resolve())));
    const taken = readPort(squatter);
    writeFileSync(portFile, `${String(taken)}\n`);

    const proxy = await startLocalProxy({
      socketPath: upstream.socketPath,
      portFile,
      pickPort: () => taken,
    });

    cleanups.push(() => proxy.close());

    expect(new URL(proxy.origin).port).not.toBe(String(taken));
    expect(readFileSync(portFile, "utf8")).toBe(`${String(taken)}\n`);
  });
});
