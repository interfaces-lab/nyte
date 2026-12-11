import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import { startLocalProxy } from "./local-proxy.ts";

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
}

async function startMockUpstream(): Promise<MockUpstream> {
  const dir = mkdtempSync(join(tmpdir(), "nyte-proxy-"));
  const socketPath = join(dir, "nyte.sock");

  cleanups.push(() => rmSync(dir, { recursive: true, force: true }));

  let seenOrigin: string | undefined = "sentinel";
  let seenCookie: string | undefined = "sentinel";

  const unixServer = createServer((req, res) => {
    seenOrigin = req.headers.origin;
    seenCookie = req.headers.cookie;
    res.setHeader("Content-Type", "text/plain");
    res.end(`ok:${req.url ?? ""}`);
  });
  const wss = new WebSocketServer({ noServer: true });

  unixServer.on("upgrade", (req, socket, head) => {
    seenOrigin = req.headers.origin;
    seenCookie = req.headers.cookie;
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

describe("startLocalProxy", () => {
  it("sets Cache-Control: no-store on the shell_token redirect and gates HTTP with HttpOnly cookie", async () => {
    const upstream = await startMockUpstream();
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath });

    cleanups.push(() => proxy.close());

    const unauth = await fetch(`${proxy.origin}/api/help`);

    expect(unauth.status).toBe(403);

    const entry = await fetch(proxy.entryUrl, { redirect: "manual" });

    expect(entry.status).toBe(302);
    expect(entry.headers.get("location")).toBe("/");
    expect(entry.headers.get("cache-control")).toBe("no-store");
    const cookie = entry.headers.get("set-cookie")?.split(";")[0] ?? "";

    expect(cookie).toMatch(/^nyte_shell=/u);

    const cross = await fetch(`${proxy.origin}/api/help`, {
      headers: { cookie, origin: "https://evil.example" },
    });

    expect(cross.status).toBe(403);

    const ok = await fetch(`${proxy.origin}/api/help`, {
      headers: { cookie, origin: proxy.origin },
    });

    expect(ok.status).toBe(200);
    expect(await ok.text()).toBe("ok:/api/help");
    expect(upstream.lastOrigin()).toBeUndefined();
    expect(upstream.lastCookie()).toBeUndefined();
  });

  it("proxies / to the Unix socket upstream by default when rendererDist is omitted", async () => {
    const upstream = await startMockUpstream();
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath });

    cleanups.push(() => proxy.close());

    const entry = await fetch(proxy.entryUrl, { redirect: "manual" });
    const cookie = entry.headers.get("set-cookie")?.split(";")[0] ?? "";

    const root = await fetch(`${proxy.origin}/`, { headers: { cookie } });

    expect(root.status).toBe(200);
    expect(await root.text()).toBe("ok:/");
    expect(upstream.lastOrigin()).toBeUndefined();
    expect(upstream.lastCookie()).toBeUndefined();
  });

  it("requires exact Origin, Host, and session cookie on WebSocket upgrade", async () => {
    const upstream = await startMockUpstream();
    const proxy = await startLocalProxy({ socketPath: upstream.socketPath });

    cleanups.push(() => proxy.close());

    const entry = await fetch(proxy.entryUrl, { redirect: "manual" });
    const cookie = entry.headers.get("set-cookie")?.split(";")[0] ?? "";
    const wsUrl = `${proxy.origin.replace("http://", "ws://")}/api/control`;

    expect(await wsUpgradeStatus(wsUrl, { cookie })).toBe(403);
    expect(await wsUpgradeStatus(wsUrl, { cookie, origin: "https://evil.example" })).toBe(403);
    expect(await wsUpgradeStatus(wsUrl, { origin: proxy.origin })).toBe(403);
    expect(
      await wsUpgradeStatus(wsUrl, { cookie, origin: proxy.origin, host: "evil.example" }),
    ).toBe(403);

    const reply = await new Promise<string>((resolve, reject) => {
      const ws = new WebSocket(wsUrl, { headers: { cookie, origin: proxy.origin } });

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
  });

  it("marks only /assets/* files immutable when rendererDist is explicitly passed", async () => {
    const upstream = await startMockUpstream();
    const distDir = join(upstream.dir, "dist");

    mkdirSync(join(distDir, "assets"), { recursive: true });
    writeFileSync(join(distDir, "index.html"), "<!doctype html><html><body>disk</body></html>");
    writeFileSync(join(distDir, "favicon.ico"), "ico-data");
    writeFileSync(join(distDir, "assets", "app-a1b2c3d4.js"), "console.log('ok');");

    const proxy = await startLocalProxy({ socketPath: upstream.socketPath, rendererDist: distDir });

    cleanups.push(() => proxy.close());

    const entry = await fetch(proxy.entryUrl, { redirect: "manual" });
    const cookie = entry.headers.get("set-cookie")?.split(";")[0] ?? "";

    const indexRes = await fetch(`${proxy.origin}/`, { headers: { cookie } });

    expect(indexRes.status).toBe(200);
    expect(indexRes.headers.get("cache-control")).toBe("no-cache");
    expect(await indexRes.text()).toContain("disk");

    const deepLinkRes = await fetch(`${proxy.origin}/chats/abc`, { headers: { cookie } });

    expect(deepLinkRes.status).toBe(200);
    expect(deepLinkRes.headers.get("cache-control")).toBe("no-cache");
    expect(await deepLinkRes.text()).toContain("disk");

    const faviconRes = await fetch(`${proxy.origin}/favicon.ico`, { headers: { cookie } });

    expect(faviconRes.status).toBe(200);
    expect(faviconRes.headers.get("cache-control")).toBe("no-cache");
    expect(await faviconRes.text()).toBe("ico-data");

    const assetRes = await fetch(`${proxy.origin}/assets/app-a1b2c3d4.js`, { headers: { cookie } });

    expect(assetRes.status).toBe(200);
    expect(assetRes.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(await assetRes.text()).toBe("console.log('ok');");
  });
});
