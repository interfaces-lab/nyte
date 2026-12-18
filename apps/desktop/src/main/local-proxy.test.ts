import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { SPLASH_MARKUP } from "../shared/splash.ts";
import { installProxyCredential, startLocalProxy } from "./local-proxy.ts";

const cleanups: (() => Promise<void> | void)[] = [];

afterEach(async () => {
  while (cleanups.length > 0) {
    const fn = cleanups.pop();

    await fn?.();
  }
});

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
      { origin, token },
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

  it("loads pages from the server, and asks again while no server answers", async () => {
    const upstream = await startMockUpstream();
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath });
    const away = await startLocalProxy({ socketPath: join(upstream.dir, "gone.sock") });

    cleanups.push(
      () => proxy.close(),
      () => away.close(),
    );

    const root = await fetch(`${proxy.origin}/`, {
      headers: { "x-nyte-shell-token": proxy.token, "sec-fetch-dest": "document" },
    });

    expect(root.status).toBe(200);
    expect(await root.text()).toBe("ok:/");

    const starting = await fetch(`${away.origin}/`, {
      headers: { "x-nyte-shell-token": away.token, "sec-fetch-dest": "document" },
    });

    expect(starting.status).toBe(503);
    const page = await starting.text();

    expect(page).toContain(SPLASH_MARKUP);
    expect(page).toContain("location.reload()");
    expect(page).toContain("#nyte-splash-since=");

    const asset = await fetch(`${away.origin}/assets/app.js`, {
      headers: { "x-nyte-shell-token": away.token },
    });

    expect(asset.status).toBe(502);
  });

  it("shows the starting page when the server takes a page and never answers, and lets go of the server's request", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nyte-proxy-"));
    const socketPath = join(dir, "nyte.sock");
    const asked = Promise.withResolvers<void>();
    const letGo = Promise.withResolvers<void>();
    const stalled = createServer((req) => {
      req.socket.once("close", () => letGo.resolve());
      asked.resolve();
    });

    await new Promise<void>((resolve) => stalled.listen(socketPath, resolve));
    const proxy = await startLocalProxy({ socketPath, pageWaitMs: 50 });

    cleanups.push(
      () => rmSync(dir, { recursive: true, force: true }),
      () =>
        new Promise<void>((resolve) => {
          stalled.closeAllConnections();
          stalled.close(() => resolve());
        }),
      () => proxy.close(),
    );

    const page = await fetch(`${proxy.origin}/`, {
      headers: { "x-nyte-shell-token": proxy.token, "sec-fetch-dest": "document" },
      signal: AbortSignal.timeout(2000),
    });

    expect(page.status).toBe(503);
    expect(await page.text()).toContain(SPLASH_MARKUP);
    await letGo.promise;
  });

  it("lets go of the server's request when the page stops asking", async () => {
    const dir = mkdtempSync(join(tmpdir(), "nyte-proxy-"));
    const socketPath = join(dir, "nyte.sock");
    const asked = Promise.withResolvers<void>();
    const letGo = Promise.withResolvers<void>();
    const stalled = createServer((req) => {
      req.socket.once("close", () => letGo.resolve());
      asked.resolve();
    });

    await new Promise<void>((resolve) => stalled.listen(socketPath, resolve));
    const proxy = await startLocalProxy({ socketPath });

    cleanups.push(
      () => rmSync(dir, { recursive: true, force: true }),
      () =>
        new Promise<void>((resolve) => {
          stalled.closeAllConnections();
          stalled.close(() => resolve());
        }),
      () => proxy.close(),
    );

    const stop = new AbortController();
    const poll = fetch(`${proxy.origin}/`, {
      headers: { "x-nyte-shell-token": proxy.token },
      signal: stop.signal,
    });

    await asked.promise;
    stop.abort();
    await expect(poll).rejects.toThrow();
    await letGo.promise;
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
      const ws = new WebSocket(wsUrl, { headers: { ...credential, origin: proxy.origin } });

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

    const address = renderer.address();
    const proxy = await startLocalProxy({
      socketPath: upstream.socketPath,
      rendererPort: typeof address === "object" && address !== null ? address.port : 0,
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
    const address = squatter.address();
    const taken = typeof address === "object" && address !== null ? address.port : 0;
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
    const address = squatter.address();
    const taken = typeof address === "object" && address !== null ? address.port : 0;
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
