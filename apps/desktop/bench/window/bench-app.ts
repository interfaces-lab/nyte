import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import { createServer } from "node:http";
import type { Server as HttpServer, ServerResponse } from "node:http";
import { extname, join, normalize, resolve } from "node:path";
import { Type } from "typebox";
import { Compile } from "typebox/compile";
import type { LaunchMarks } from "./launch-timeline.ts";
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

export interface StaticRenderer {
  readonly root: string;
  readonly port: number;
  close(): Promise<void>;
}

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

export interface LaunchOptions {
  /** A packaged app whose first script is the bench's. The built Electron runs that script without it. */
  readonly executable?: string;
  /** The environment the app gets in place of this process's. */
  readonly env?: NodeJS.ProcessEnv;
  readonly home?: string;
  readonly userData: string;
  readonly rendererPort?: number | undefined;
  readonly shots: string;
  readonly prefix: string;
}

export type BenchElectron = Pick<
  typeof Electron.CrossProcessExports,
  "app" | "BrowserWindow" | "Menu" | "nativeImage" | "nativeTheme" | "webContents"
>;

export interface BenchMain {
  readonly launch: LaunchMarks;
  readonly windows: ReadonlyMap<number, WindowRecord>;
  prefix: string;
  reveals: boolean;
  cover: Electron.BrowserWindow | undefined;
  capture(window: Electron.BrowserWindow, name: string): Promise<WindowShot | undefined>;
  screenshot(window: Electron.BrowserWindow, name: string): Promise<string | undefined>;
}

export interface BenchApp {
  evaluate<R, A = undefined>(
    run: (electron: BenchElectron, arg: A, main: BenchMain) => R | Promise<R>,
    arg?: A,
  ): Promise<Awaited<R>>;
  inPage<R>(id: number, expression: string): Promise<R>;
  close(): Promise<boolean>;
}

const answered = Compile(
  Type.Object({ value: Type.Optional(Type.Unknown()), error: Type.Optional(Type.String()) }),
);

async function electronBinary(): Promise<string> {
  const folder = join(DESKTOP, "node_modules/electron");

  return join(folder, "dist", (await readFile(join(folder, "path.txt"), "utf8")).trim());
}

export async function launchApp(options: LaunchOptions): Promise<BenchApp> {
  const {
    ELECTRON_RUN_AS_NODE: _node,
    NYTE_RENDERER_PORT: _port,
    NYTE_RENDERER_URL: _url,
    ...env
  } = options.env ?? process.env;
  const token = randomBytes(16).toString("hex");
  const flag = `--user-data-dir=${options.userData}`;
  const [program, args] =
    options.executable === undefined
      ? [await electronBinary(), [ENTRY, flag]]
      : [options.executable, [flag]];
  const child = spawn(program, args, {
    cwd: DESKTOP,
    env: {
      ...env,
      ...(options.home === undefined ? {} : { NYTE_HOME: options.home }),
      ...(options.rendererPort === undefined
        ? {}
        : { NYTE_RENDERER_PORT: String(options.rendererPort) }),
      WINDOW_BENCH_SHOTS: options.shots,
      WINDOW_BENCH_PREFIX: options.prefix,
      WINDOW_BENCH_TOKEN: token,
    },
    stdio: ["pipe", "pipe", "pipe"],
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
