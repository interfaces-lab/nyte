import { readFile, realpath, stat } from "node:fs/promises";
import type { ServerResponse } from "node:http";
import { isAbsolute, join, posix, relative, sep } from "node:path";

export interface UiFolder {
  readonly kind: "bundle" | "build";
  readonly folder: string;
}

/** Resolves a regular file inside the canonical build folder, including through symlinks. */
export async function buildFile(folder: string, name: string): Promise<string | undefined> {
  try {
    const file = await realpath(join(folder, name));
    const path = relative(folder, file);

    if (isAbsolute(path) || path === ".." || path.startsWith(`..${sep}`)) return undefined;

    return (await stat(file)).isFile() ? file : undefined;
  } catch {
    return undefined;
  }
}

const TYPES: Readonly<Record<string, string>> = {
  ".avif": "image/avif",
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".wasm": "application/wasm",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

/** Serves a frontend file or its entry point for a client-side route. */
export async function sendUi(
  source: UiFolder,
  pathname: string,
  res: ServerResponse,
): Promise<void> {
  res.setHeader("X-Content-Type-Options", "nosniff");
  let name = pathname === "/" ? "index.html" : pathname.slice(1);

  if (source.kind === "build") {
    try {
      name = decodeURIComponent(name);
    } catch {
      return missing(res);
    }
    if (name.includes("\\") || name.includes("\0") || name.split("/").includes("..")) {
      return missing(res);
    }
  }
  let bytes = await readUi(source, name);

  if (bytes === undefined && !name.startsWith("assets/") && posix.extname(name) === "") {
    name = "index.html";
    bytes = await readUi(source, name);
  }

  if (bytes === undefined) return missing(res);

  res.writeHead(200, {
    "Content-Type": TYPES[posix.extname(name)] ?? "application/octet-stream",
    "Content-Length": bytes.length,
    "Cache-Control":
      source.kind === "build"
        ? "no-store"
        : name.startsWith("assets/")
          ? "public, max-age=31536000, immutable"
          : "no-cache",
  });
  res.end(bytes);
}

function missing(res: ServerResponse): void {
  res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" }).end("404 page not found\n");
}

async function readUi({ kind, folder }: UiFolder, name: string): Promise<Buffer | undefined> {
  try {
    const file = kind === "bundle" ? join(folder, name) : await buildFile(folder, name);

    return file === undefined ? undefined : await readFile(file);
  } catch {
    return undefined;
  }
}
