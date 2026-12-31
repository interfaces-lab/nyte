import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileHostStore } from "@nyte-ai/sdk/connect/node";
import { afterEach, expect, test } from "vitest";
import { WebSocket, WebSocketServer } from "ws";
import type { ShellHost } from "../../shared/hosts-contract.ts";
import { CREDENTIAL_HEADER } from "../local-proxy.ts";
import { startHosts } from "./hosts.ts";

const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0).toReversed()) cleanup();
});

async function startServer(name: string) {
  const heard: { path: string; headers: IncomingHttpHeaders }[] = [];
  const server = createServer((req, res) => {
    heard.push({ path: req.url ?? "", headers: req.headers });
    req.pipe(res.writeHead(200, { "x-server": name }));
  });
  const sockets = new WebSocketServer({ server });

  sockets.on("connection", (socket, req) => {
    heard.push({ path: req.url ?? "", headers: req.headers });
    socket.on("message", (data) => {
      if (Buffer.isBuffer(data) && data.toString() === "ping") socket.send(name);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const port = typeof address === "object" && address !== null ? address.port : 0;

  cleanups.push(() => {
    for (const socket of sockets.clients) socket.terminate();
    server.closeAllConnections();
    server.close();
  });

  return { heard, host: `127.0.0.1:${String(port)}`, address: `http://127.0.0.1:${String(port)}` };
}

function kept() {
  const folder = mkdtempSync(join(tmpdir(), "nyte-hosts-"));
  const store = fileHostStore(join(folder, "hosts.json"));

  cleanups.push(() => rmSync(folder, { recursive: true, force: true }));

  return { folder, store };
}

function start({ folder, store }: ReturnType<typeof kept>) {
  const announced: (readonly ShellHost[])[] = [];
  const hosts = startHosts({
    store,
    portFolder: join(folder, "ports"),
    renderers: { bundled: { kind: "bundle", folder } },
    changed: (list) => announced.push(list),
  });

  cleanups.push(() => hosts.stop());

  return { hosts, announced };
}

test("each host has an origin of its own that reaches that host, by its own name and without the page's origin or credential", async () => {
  const place = kept();
  const [air, mini] = [await startServer("air"), await startServer("mini")];

  place.store.save({ id: "a", name: "Air", address: air.address });
  place.store.save({ id: "m", name: "Mini", address: mini.address });
  const { hosts } = start(place);
  const [toAir, toMini] = [await hosts.route("a"), await hosts.route("m")];

  expect(toAir.proxy.origin).not.toBe(toMini.proxy.origin);
  expect(hosts.at(toMini.proxy.origin)).toBe(toMini);

  const headers = { [CREDENTIAL_HEADER]: toMini.proxy.token, origin: toMini.proxy.origin };
  const answer = await fetch(`${toMini.proxy.origin}/api/attachments?id=1`, {
    method: "PUT",
    headers,
    body: "bytes",
  });

  expect([answer.headers.get("x-server"), await answer.text()]).toEqual(["mini", "bytes"]);
  const asked = mini.heard.find(({ path }) => path.startsWith("/api/attachments"));

  expect(asked?.headers.host).toBe(mini.host);
  expect(asked?.headers.origin).toBeUndefined();
  expect(asked?.headers[CREDENTIAL_HEADER]).toBeUndefined();

  const socket = new WebSocket(`${toAir.proxy.origin.replace("http", "ws")}/api/data`, {
    headers: { [CREDENTIAL_HEADER]: toAir.proxy.token, origin: toAir.proxy.origin },
  });

  cleanups.push(() => socket.terminate());
  await new Promise((resolve) => socket.once("open", resolve));
  socket.send("ping");
  const [said] = await once(socket, "message");

  expect(Buffer.isBuffer(said) && said.toString()).toBe("air");
  expect(air.heard.find(({ path }) => path === "/api/data")?.headers.host).toBe(air.host);
});

test("one host's credential doesn't open another host's proxy", async () => {
  const place = kept();
  const [air, mini] = [await startServer("air"), await startServer("mini")];

  place.store.save({ id: "a", name: "Air", address: air.address });
  place.store.save({ id: "m", name: "Mini", address: mini.address });
  const { hosts } = start(place);
  const [toAir, toMini] = [await hosts.route("a"), await hosts.route("m")];
  const answer = await fetch(`${toMini.proxy.origin}/api/files`, {
    headers: { [CREDENTIAL_HEADER]: toAir.proxy.token },
  });

  expect(answer.status).toBe(403);
});

test("a host keeps its origin after a relaunch, so its windows find their drafts", async () => {
  const place = kept();
  const air = await startServer("air");

  place.store.save({ id: "a", name: "Air", address: air.address });
  const first = start(place).hosts;
  const { proxy } = await first.route("a");

  first.stop();
  await expect
    .poll(async () =>
      fetch(proxy.origin).then(
        () => "up",
        () => "down",
      ),
    )
    .toBe("down");
  const again = await start(place).hosts.route("a");

  expect(again.proxy.origin).toBe(proxy.origin);
});

test("a forgotten host leaves the list and its proxy stops", async () => {
  const place = kept();
  const air = await startServer("air");

  place.store.save({ id: "a", name: "Air", address: air.address });
  const { hosts, announced } = start(place);
  const { proxy } = await hosts.route("a");

  expect(await hosts.remove("a")).toBe(proxy.origin);
  expect([hosts.list(), announced.at(-1), hosts.at(proxy.origin)]).toEqual([[], [], undefined]);
  await expect(hosts.route("a")).rejects.toThrow("isn't paired");
});

test("text that is no pairing link says so and asks nobody", async () => {
  const { hosts } = start(kept());
  const steps: unknown[] = [];

  expect(
    await hosts.pair(
      "https://example.com",
      (step) => steps.push(step),
      new AbortController().signal,
    ),
  ).toEqual({ kind: "failed", message: "That isn't a Nyte pairing link." });
  expect(steps).toEqual([]);
});
