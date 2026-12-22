import { createServer } from "node:http";
import type { Server } from "node:http";
import { afterEach, beforeEach, expect, test } from "vitest";
import { previewUrl } from "../../shared/file-preview.ts";
import { servePreview } from "./file-preview.ts";

let server: Server;
let origin: string;
let asked: number;

beforeEach(async () => {
  asked = 0;
  server = createServer((req, res) => {
    asked += 1;
    res.writeHead(req.headers.range ? 206 : 200, {
      "Content-Type": "text/html",
      "Content-Disposition": "attachment",
      "Content-Security-Policy": "sandbox",
    });
    res.end(new URL(req.url ?? "/", origin).searchParams.get("path"));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();

  origin = `http://127.0.0.1:${typeof address === "object" ? String(address?.port) : ""}`;
});

afterEach(() => void server.close());

const open = (path: string, headers?: Record<string, string>): Promise<Response> =>
  servePreview(
    { origin, token: "t" },
    new Request(previewUrl({ folder: "/work", path }), { headers }),
  );

test("a folder opens its index, as a page that may run", async () => {
  const page = await open("docs/");

  expect([page.status, await page.text()]).toEqual([200, "docs/index.html"]);
  expect(page.headers.get("content-type")).toBe("text/html");
  expect(page.headers.get("content-disposition")).toBeNull();
  expect(page.headers.get("content-security-policy")).toBeNull();
});

test("a range reaches the server, so media can seek", async () => {
  expect((await open("a.mp4", { range: "bytes=0-1" })).status).toBe(206);
});

test.each([".env", "docs/.secret/a.html"])("%s never reaches the server", async (path) => {
  expect((await open(path)).status).toBe(403);
  expect(asked).toBe(0);
});
