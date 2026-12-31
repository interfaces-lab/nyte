import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Server } from "./client.ts";
import { dial } from "./node.ts";

export const SERVER_START_MS = 180_000;
const SERVER_STOP_MS = 5000;

export interface TestServer {
  readonly server: Server;
  readonly socket: string;
  readonly engineSocket: string;
  restart(): Promise<void>;
  stop(): Promise<void>;
}

export interface TestRepo {
  readonly dir: string;
  git(...args: readonly string[]): string;
  write(path: string, content: string | Uint8Array): void;
}

const NO_HOME = "/nyte-test-no-home";
const GIT_ENV = {
  ...process.env,
  HOME: NO_HOME,
  XDG_CONFIG_HOME: join(NO_HOME, ".config"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Ada",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_COMMITTER_NAME: "Ada",
  GIT_COMMITTER_EMAIL: "ada@example.com",
  LC_ALL: "C",
};

const SHARED_BUILD = "/tmp/nyte-test-server";

export async function startServer(): Promise<TestServer> {
  const dir = mkdtempSync("/tmp/nyte-t-");
  const binary = process.env.NYTE_BIN ?? join(dir, "nyte");
  if (process.env.NYTE_BIN === undefined) {
    // WARNING: a build to a new path links nyte again, in 1 GB of memory. The lock lets one build serve every test file.
    execFileSync(
      "lockf",
      [
        "-k",
        `${SHARED_BUILD}.lock`,
        "sh",
        "-c",
        'sh scripts/vt.sh go build -ldflags=-w -o="$0" ./cmd/nyte && ln "$0" "$1"',
        SHARED_BUILD,
        binary,
      ],
      { cwd: resolve(import.meta.dirname, "../../../../server"), stdio: "inherit" },
    );
  }

  const user = join(dir, "user");
  mkdirSync(user);
  const env = {
    ...GIT_ENV,
    HOME: user,
    XDG_CONFIG_HOME: join(user, ".config"),
    NYTE_HOME: join(dir, "home"),
  };
  const socket = join(dir, "home", "server", "nyte.sock");

  const run = async () => {
    // WARNING: Never "inherit" output here; a server left running then hangs vitest and turbo.
    const child = spawn(binary, ["server", "run", "--engine=false"], {
      env,
      stdio: ["ignore", "pipe", "pipe"],
    });
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
    const exited = new Promise<void>((done) => child.once("exit", () => done()));
    for (; child.exitCode === null; await new Promise((r) => setTimeout(r, 10))) {
      if (!existsSync(socket)) continue;
      const server = dial(socket);
      try {
        await server.call("server.version", {});
        return {
          server,
          end: async () => {
            server.close();
            child.kill("SIGTERM");
            let ignored = false;
            const late = setTimeout(() => {
              ignored = true;
              child.kill("SIGKILL");
            }, SERVER_STOP_MS);
            await exited;
            clearTimeout(late);
            if (ignored) {
              throw new Error(
                `nyte server run was still going ${SERVER_STOP_MS} ms after SIGTERM, so it was killed`,
              );
            }
          },
        };
      } catch {
        server.close();
      }
    }
    throw new Error(`nyte server run exited ${child.exitCode}`);
  };

  let current = await run();
  return {
    get server() {
      return current.server;
    },
    socket,
    engineSocket: join(dir, "home", "server", "engine.sock"),
    async restart() {
      await current.end();
      current = await run();
    },
    async stop() {
      try {
        await current.end();
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

export function makeRepo(): TestRepo {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "nyte-test-")));
  const git = (...args: readonly string[]): string =>
    execFileSync("git", args, { cwd: dir, env: GIT_ENV, encoding: "utf8" });
  git("init", "-q", "-b", "main");
  return {
    dir,
    git,
    write(path, content) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    },
  };
}
