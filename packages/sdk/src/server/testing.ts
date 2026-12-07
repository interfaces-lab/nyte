import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { Server } from "./client.ts";
import { dial } from "./node.ts";

/** How long the first `go build` of the server may take. Later ones come from Go's cache. */
export const SERVER_START_MS = 180_000;

export interface TestServer {
  /** A connection on the owner's socket, to the server as it runs now. */
  readonly server: Server;
  readonly socket: string;
  /** The socket an engine connects to. */
  readonly engineSocket: string;
  /** Ends the server and runs it again on the same home. `server` is then a new connection. */
  restart(): Promise<void>;
  stop(): Promise<void>;
}

export interface TestRepo {
  readonly dir: string;
  git(...args: readonly string[]): string;
  write(path: string, content: string | Uint8Array): void;
}

const home = mkdtempSync(join(tmpdir(), "nyte-test-home-"));

const GIT_ENV = {
  ...process.env,
  HOME: home,
  XDG_CONFIG_HOME: join(home, ".config"),
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: "/dev/null",
  GIT_AUTHOR_NAME: "Ada",
  GIT_AUTHOR_EMAIL: "ada@example.com",
  GIT_COMMITTER_NAME: "Ada",
  GIT_COMMITTER_EMAIL: "ada@example.com",
  LC_ALL: "C",
};

/**
 * Builds this checkout's server and runs it on a home of its own until `stop`, with no engine.
 * `NYTE_BIN` names a binary to run instead of building one. The server and the repositories of
 * `makeRepo` run git with the user's and the system's configuration turned off. The home sits in
 * `/tmp` because a Unix socket path holds 104 bytes.
 */
export async function startServer(): Promise<TestServer> {
  const dir = mkdtempSync("/tmp/nyte-t-");
  const binary = process.env.NYTE_BIN ?? join(dir, "nyte");

  if (process.env.NYTE_BIN === undefined) {
    execFileSync("sh", ["scripts/vt.sh", "go", "build", "-o", binary, "./cmd/nyte"], {
      cwd: resolve(import.meta.dirname, "../../../../server"),
      stdio: "inherit",
    });
  }

  const env = { ...GIT_ENV, NYTE_HOME: join(dir, "home") };
  const socket = join(dir, "home", "server", "nyte.sock");

  const run = async (): Promise<{ readonly server: Server; end(): Promise<void> }> => {
    const running = spawn(binary, ["server", "run", "--engine=false"], { env, stdio: "inherit" });
    const exited = new Promise<void>((done) => running.once("exit", () => done()));

    for (;;) {
      if (running.exitCode !== null) throw new Error(`nyte server run exited ${running.exitCode}`);

      if (existsSync(socket)) {
        const server = dial(socket);

        try {
          await server.call("server.version", {});

          return {
            server,
            async end() {
              server.close();
              running.kill("SIGTERM");
              await exited;
            },
          };
        } catch {
          server.close();
        }
      }

      await new Promise((wait) => setTimeout(wait, 10));
    }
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
      await current.end();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Makes an empty repository in a temporary folder, with `main` as its first branch. `dir` is its real path, which is the one the server reports. */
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
