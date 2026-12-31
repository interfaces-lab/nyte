import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const APPLICATION_NYTE = "/Applications/Nyte.app/Contents/Resources/nyte";

/** Returns the NYTE_HOME directory for development commands. */
export function defaultDevHome(env = process.env) {
  return env["NYTE_HOME"] || join(homedir(), ".nyte-dev");
}

/** Finds an existing nyte executable without building one. */
export function findNyteBinary({ env = process.env, repoRoot, home } = {}) {
  return [
    env["NYTE_EXECUTABLE"],
    repoRoot && join(repoRoot, "server", "nyte"),
    home && join(home, "bin", "nyte"),
    APPLICATION_NYTE,
  ].find((candidate) => Boolean(candidate) && existsSync(candidate));
}

/** Probes the Nyte server at home without starting or restarting it. */
export async function probeServer(home, { env = process.env, repoRoot, nyte } = {}) {
  const socket = join(home, "server", "nyte.sock");
  const binary = nyte ?? findNyteBinary({ env, repoRoot, home });

  if (!existsSync(socket)) return { state: "stopped", home, socket, nyte: binary };

  if (binary !== undefined) {
    try {
      const { stdout } = await execFileAsync(
        binary,
        ["server", "status", "--json", "--home", home],
        { env: { ...env, NYTE_HOME: home }, timeout: 5000 },
      );
      const parsed = JSON.parse(stdout);

      return {
        state: parsed.state,
        name: parsed.name || undefined,
        version: parsed.version || undefined,
        build: parsed.build || undefined,
        thisBuild: parsed.this_build || undefined,
        engine: parsed.engine || undefined,
        home: parsed.home || home,
        socket: parsed.sockets?.owner || socket,
        nyte: binary,
      };
    } catch {}
  }

  return {
    state: (await socketAnswers(socket)) ? "running" : "stopped",
    home,
    socket,
    nyte: binary,
  };
}

/** Formats aligned cli-design status rows describing the probed Nyte server. */
export function serverRows(status) {
  if (status.state !== "running") {
    return [
      ["Server", status.state],
      ["Home", status.home],
      ["Socket", status.socket],
    ];
  }

  const version =
    status.version && status.build
      ? `${status.version} (build ${status.build})`
      : status.version || (status.build ? `build ${status.build}` : undefined);

  return [
    ["Server", status.name ?? "running"],
    ...(version ? [["Version", version]] : []),
    ...(status.engine ? [["Engine", status.engine.replaceAll("_", " ")]] : []),
    ["Home", status.home],
    ["Socket", status.socket],
  ];
}

function socketAnswers(socketPath) {
  return new Promise((resolve) => {
    const client = createConnection(socketPath);
    const done = (reachable) => {
      client.destroy();
      resolve(reachable);
    };

    client.setTimeout(1000);
    client.once("connect", () => done(true));
    client.once("timeout", () => done(false));
    client.once("error", () => done(false));
  });
}
