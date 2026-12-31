import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { agentEnv, findExecutable } from "../agents/find.ts";
import { nonEmpty, parseJson, strings, untilAborted } from "../read.ts";
import { SDK_VERSION } from "./grok-build-sdk-edits.ts";
import { readFileText } from "./harness.ts";
import { runTool } from "./installation.ts";
import type { AgentCopy } from "./updates.ts";

interface InstalledSdk {
  readonly version: string;
  readonly folder: string;
}

const PACKAGE = "@cursor/sdk";

/**
 * Installs the `@cursor/sdk` version Nyte's edits fit in `folder`, one version a folder, and names the one in use in `current`.
 * A worker keeps the folder it started with, so an update never changes files under one.
 */
export function sdkInstall(folder: string, env: NodeJS.ProcessEnv) {
  const current = path.join(folder, "current");
  const npmEnv = agentEnv(env);
  let installing: Promise<InstalledSdk> | undefined;

  const installed = (): InstalledSdk | undefined => {
    const version = nonEmpty(readFileText(current)?.trim());

    if (version === undefined) return undefined;
    const at = path.join(folder, version);

    return existsSync(path.join(at, "node_modules", PACKAGE, "package.json"))
      ? { version, folder: at }
      : undefined;
  };

  const install = (signal?: AbortSignal): Promise<InstalledSdk> => {
    installing ??= installLatest(folder, current, npmEnv).finally(() => {
      installing = undefined;
    });

    return untilAborted(installing, signal);
  };

  const copy: AgentCopy = {
    version: () => installed()?.version,
    command: `npm install ${PACKAGE}@${SDK_VERSION}`,
    latest: (signal) => findLatest(npmEnv, signal),
    install: async (signal) => {
      await install(signal);
    },
  };

  return {
    installed,
    ensure: async (signal?: AbortSignal) => installed() ?? (await install(signal)),
    copy,
  };
}

const INSTALL_MS = 10 * 60_000;
const VERSION_FOLDER = /^\d+\.\d+\.\d+/u;
const NO_NPM = `Grok Build runs on ${PACKAGE}, which Nyte installs with npm, and no npm was found. Install Node.js from https://nodejs.org, then try again.`;

async function installLatest(
  folder: string,
  current: string,
  npmEnv: NodeJS.ProcessEnv,
): Promise<InstalledSdk> {
  const npm = findExecutable("npm", npmEnv);

  if (npm === undefined) throw new Error(NO_NPM);
  const staging = path.join(folder, `.staging-${randomUUID()}`);

  mkdirSync(staging, { recursive: true });
  try {
    writeFileSync(path.join(staging, "package.json"), '{ "private": true }\n');
    const { error } = await runTool(
      npm,
      [
        "install",
        "--prefix",
        staging,
        "--no-audit",
        "--no-fund",
        "--ignore-scripts",
        "--omit=dev",
        "--loglevel=error",
        `${PACKAGE}@${SDK_VERSION}`,
      ],
      npmEnv,
      { timeout: INSTALL_MS },
    );

    if (error !== undefined) throw new Error(`npm couldn't install ${PACKAGE}: ${error}`);
    const version = nonEmpty(
      parseJson(readFileText(path.join(staging, "node_modules", PACKAGE, "package.json")) ?? "")?.[
        "version"
      ],
    );

    if (version === undefined) throw new Error(`npm finished, but ${PACKAGE} isn't there.`);
    const at = path.join(folder, version);
    const previous = readFileText(current)?.trim();

    if (!existsSync(at)) renameSync(staging, at);
    writeFileSync(`${current}.tmp`, version);
    renameSync(`${current}.tmp`, current);
    for (const name of readdirSync(folder)) {
      if (VERSION_FOLDER.test(name) && name !== version && name !== previous) {
        rmSync(path.join(folder, name), { recursive: true, force: true });
      }
    }

    return { version, folder: at };
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

async function findLatest(
  npmEnv: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string | undefined> {
  const npm = findExecutable("npm", npmEnv);

  if (npm === undefined) return undefined;
  const { stdout, error } = await runTool(
    npm,
    ["view", `${PACKAGE}@${SDK_VERSION}`, "version", "--json"],
    npmEnv,
    { signal },
  );

  if (error !== undefined) return undefined;
  try {
    const versions: unknown = JSON.parse(stdout);

    return Array.isArray(versions) ? strings(versions).at(-1) : nonEmpty(versions);
  } catch {
    return undefined;
  }
}
