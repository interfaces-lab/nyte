import { readFile } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { join, posix } from "node:path";

const TYPES: Readonly<Record<string, string>> = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".woff2": "font/woff2",
};

export async function sendUi(folder: string, pathname: string, res: ServerResponse): Promise<void> {
  const read = (name: string): Promise<Buffer | undefined> =>
    readFile(join(folder, name)).catch(() => undefined);
  let name = pathname.slice(1);
  let bytes = await read(name);

  if (bytes === undefined && !name.startsWith("assets/") && posix.extname(name) === "") {
    name = "index.html";
    bytes = await read(name);
  }

  res.setHeader("X-Content-Type-Options", "nosniff");

  if (bytes === undefined) {
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 page not found\n");

    return;
  }

  res.writeHead(200, {
    "Content-Type": TYPES[posix.extname(name)] ?? "application/octet-stream",
    "Content-Length": bytes.length,
    "Cache-Control": name.startsWith("assets/")
      ? "public, max-age=31536000, immutable"
      : "no-cache",
  });
  res.end(bytes);
}
