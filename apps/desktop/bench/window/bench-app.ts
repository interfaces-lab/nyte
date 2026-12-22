import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server as HttpServer, ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { WindowRecord, WindowShot } from "./window-report.ts";

const DESKTOP = resolve(import.meta.dirname, "../..");
const RENDERER = join(DESKTOP, "out/renderer");
const ENTRY = join(import.meta.dirname, "electron-main.mjs");

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".wasm": "application/wasm",
  ".map": "application/json",
};

/** A running {@link serveRenderer} server. */
export interface StaticRenderer {
  /** The folder it serves. */
  readonly root: string;
  /** The port it listens on at 127.0.0.1. */
  readonly port: number;
  close(): Promise<void>;
}

/** Answers a request for `pathname` with the file it names in the renderer build at `root`. */
export function sendRendererFile(root: string, pathname: string, res: ServerResponse): void {
  const file = normalize(
    join(root, pathname === "/" ? "index.html" : decodeURIComponent(pathname)),
  );

  if (!file.startsWith(root)) {
    res.writeHead(403).end();

    return;
  }
  void stat(file).then(
    (found) => {
      if (!found.isFile()) {
        res.writeHead(404).end();

        return;
      }
      res.writeHead(200, {
        "content-type": TYPES[extname(file)] ?? "application/octet-stream",
        "content-length": found.size,
        "cache-control": pathname.startsWith("/assets/") ? "public, max-age=31536000" : "no-cache",
      });
      createReadStream(file).pipe(res);
    },
    () => res.writeHead(404).end(),
  );
}

/**
 * Serves a `vite build` output, `out/renderer` unless `root` names another, as plain files for the
 * app's proxy to forward page requests to in place of the server's embedded copy. It isn't a dev
 * server.
 */
export async function serveRenderer(root = RENDERER): Promise<StaticRenderer> {
  const server: HttpServer = createServer((req, res) => {
    sendRendererFile(root, new URL(req.url ?? "/", "http://localhost").pathname, res);
  });

  await new Promise<void>((listening) => server.listen(0, "127.0.0.1", listening));

  const address = server.address();

  if (address === null || typeof address === "string") throw new Error("The renderer has no port");

  return {
    root,
    port: address.port,
    close: () => new Promise((closed) => server.close(() => closed())),
  };
}

/** How {@link launchApp} starts the app. */
export interface LaunchOptions {
  /** The Nyte home the app runs against, as `NYTE_HOME`. */
  readonly home: string;
  /** Electron's user data folder. */
  readonly userData: string;
  /** The port the app's proxy takes pages from. Without it, pages come from the home's server socket. */
  readonly rendererPort: number | undefined;
  /** The folder the app saves its pictures in. */
  readonly shots: string;
  /** Names the first window's pictures. */
  readonly prefix: string;
}

/** The parts of the electron module a bench call gets, as `electron-main.mjs` hands them over. */
export type BenchElectron = Pick<
  typeof Electron.CrossProcessExports,
  "app" | "BrowserWindow" | "Menu" | "nativeTheme" | "webContents"
>;

/** What `electron-main.mjs` keeps about the app's windows, handed to every bench call. */
export interface BenchMain {
  readonly windows: ReadonlyMap<number, WindowRecord>;
  /** Names the pictures of the next window to open or show. */
  prefix: string;
  /** Whether later shows and restores take pictures too, not only a window's first show. */
  reveals: boolean;
  /** A window laid over the app's, to cover it. */
  cover: Electron.BrowserWindow | undefined;
  capture(window: Electron.BrowserWindow, name: string): Promise<WindowShot | undefined>;
  /** The window as the screen shows it, its material and all, through `screencapture`. */
  screenshot(window: Electron.BrowserWindow, name: string): Promise<string | undefined>;
}

/** The app under the bench, driven through its main process. */
export interface BenchApp {
  /**
   * Runs `run` in the main process, and answers with what it returns. Like Playwright's
   * `evaluate`, it goes over as source: it can't use anything from the bench's scope.
   */
  evaluate<R, A = undefined>(
    run: (electron: BenchElectron, arg: A, main: BenchMain) => R | Promise<R>,
    arg?: A,
  ): Promise<Awaited<R>>;
  /** Runs `expression` in the page of webContents `id`, and answers with its value. */
  inPage<R>(id: number, expression: string): Promise<R>;
  /** Quits the app. False when it didn't exit in 15 seconds and had to be killed. */
  close(): Promise<boolean>;
}

const answered = Compile(
  Type.Object({ value: Type.Optional(Type.Unknown()), error: Type.Optional(Type.String()) }),
);

async function electronBinary(): Promise<string> {
  const folder = join(DESKTOP, "node_modules/electron");

  return join(folder, "dist", (await readFile(join(folder, "path.txt"), "utf8")).trim());
}

/**
 * Starts the built app under Electron with `electron-main.mjs` as its entry, and waits up to a
 * minute for its control port. Every call to the app carries a random token, so no other process
 * can drive it. Close the returned app when done.
 */
export async function launchApp(options: LaunchOptions): Promise<BenchApp> {
  const {
    ELECTRON_RUN_AS_NODE: _node,
    NYTE_RENDERER_PORT: _port,
    NYTE_RENDERER_URL: _url,
    ...env
  } = process.env;
  const token = randomBytes(16).toString("hex");
  const child = spawn(await electronBinary(), [ENTRY, `--user-data-dir=${options.userData}`], {
    cwd: DESKTOP,
    env: {
      ...env,
      NYTE_HOME: options.home,
      ...(options.rendererPort === undefined
        ? {}
        : { NYTE_RENDERER_PORT: String(options.rendererPort) }),
      WINDOW_BENCH_SHOTS: options.shots,
      WINDOW_BENCH_PREFIX: options.prefix,
      WINDOW_BENCH_TOKEN: token,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const exited = new Promise<void>((done) => child.once("exit", () => done()));
  let output = "";
  const port = await new Promise<number>((found, failed) => {
    const timer = setTimeout(() => failed(new Error(`The app didn't start:\n${output}`)), 60_000);
    const read = (chunk: Buffer): void => {
      output = (output + chunk.toString()).slice(-8000);
      const match = /WINDOW_BENCH_CONTROL (\d+)/u.exec(output);

      if (match?.[1] !== undefined) {
        clearTimeout(timer);
        found(Number(match[1]));
      }
    };

    child.stdout.on("data", read);
    child.stderr.on("data", read);
    void exited.then(() => failed(new Error(`The app exited:\n${output}`)));
  });

  const call = async (source: string, arg: unknown): Promise<unknown> => {
    const response = await fetch(`http://127.0.0.1:${String(port)}/`, {
      method: "POST",
      headers: { "x-window-bench-token": token, "content-type": "application/json" },
      body: JSON.stringify({ source, arg }),
    });
    const answer = answered.Parse(await response.json());

    if (answer.error !== undefined) throw new Error(answer.error);

    return answer.value;
  };

  return {
    evaluate: async (run, arg) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the value is what `run` returned in the main process, as JSON
      (await call(run.toString(), arg)) as never,
    inPage: async (id, expression) =>
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the value is what `expression` came to in the page, as JSON
      (await call(
        String(
          async ({ webContents }: BenchElectron, input: { id: number; expression: string }) => {
            const target = webContents.fromId(input.id);

            if (target === undefined || target.isDestroyed()) {
              throw new Error(`There is no page ${String(input.id)}`);
            }

            return target.executeJavaScript(input.expression);
          },
        ),
        { id, expression },
      )) as never,
    async close() {
      await call(
        String(({ app }: BenchElectron) => {
          setTimeout(() => app.quit(), 0);
        }),
        undefined,
      ).catch(() => undefined);
      const killed = setTimeout(() => child.kill("SIGKILL"), 15_000);

      await exited;
      clearTimeout(killed);

      return child.signalCode === null;
    },
  };
}
