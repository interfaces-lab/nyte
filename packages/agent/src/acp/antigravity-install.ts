import { execFile } from "node:child_process";
import { accessSync, constants as fsConstants } from "node:fs";
import { open, realpath, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { Link } from "../link.ts";
import { readBoolean, readNumber, readRecord, readString } from "./protocol.ts";

const execFileAsync = promisify(execFile);

export const ANTIGRAVITY_MIN_VERSION = "1.5.1";
export const ANTIGRAVITY_STEER_VERSION = "1.5.0";
export const ANTIGRAVITY_USAGE_MIN_VERSION = "1.5.22";

const PROBE_TIMEOUT_MS = 5000;
const PROBE_BLOB_NAME = "antigravity/probe";

const SCRUBBED_ENV_KEYS = new Set([
  "AGY_CLI_DISABLE_AUTO_UPDATE",
  "CHROME_CRASHPAD_PIPE_NAME",
  "ELECTRON_RUN_AS_NODE",
  "PYTHONUNBUFFERED",
]);

export interface AntigravityInstallProbe {
  readonly available: boolean;
  readonly executablePath?: string;
  readonly realPath?: string;
  readonly version?: string;
  readonly supportsAcp: boolean;
  readonly meetsMinVersion: boolean;
  readonly supportsUsage: boolean;
  readonly reason?: string;
}

interface CachedProbe {
  readonly executablePath: string;
  readonly realPath: string;
  readonly size: number;
  readonly mtimeMs: number;
  readonly version?: string;
  readonly supportsAcp: boolean;
}

export function parseAntigravityVersion(
  raw: string | undefined,
): readonly [number, number, number] | undefined {
  if (raw === undefined) return undefined;
  const match = /(?:^|[^0-9])(?:v|agy_acp_server_)?(\d+)\.(\d+)\.(\d+)/.exec(raw.trim());
  if (match === null) return undefined;
  return [Number(match[1]), Number(match[2]), Number(match[3])];
}

export function compareAntigravityVersions(
  left: readonly [number, number, number],
  right: readonly [number, number, number],
): number {
  for (let i = 0; i < 3; i += 1) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

export function versionAtLeast(version: string | undefined, minimum: string): boolean {
  const parsed = parseAntigravityVersion(version);
  const target = parseAntigravityVersion(minimum);
  if (parsed === undefined || target === undefined) return false;
  return compareAntigravityVersions(parsed, target) >= 0;
}

export function resolveGeminiHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = env.GEMINI_HOME?.trim();
  return override && override.length > 0 ? override : path.join(os.homedir(), ".gemini");
}

export function buildAntigravityEnv(
  baseEnv: NodeJS.ProcessEnv,
  options?: {
    readonly treeTag?: string;
    readonly headlessAuth?: boolean;
  },
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    if (value === undefined) continue;
    if (SCRUBBED_ENV_KEYS.has(key.toUpperCase())) continue;
    if (options?.headlessAuth && (key === "DISPLAY" || key === "WAYLAND_DISPLAY")) continue;
    env[key] = value;
  }

  env.AGY_CLI_DISABLE_AUTO_UPDATE = "true";
  env.PYTHONUNBUFFERED = "1";

  if (options?.headlessAuth) {
    env.SSH_CONNECTION = baseEnv.SSH_CONNECTION || "127.0.0.1 0 127.0.0.1 0";
  }

  if (options?.treeTag !== undefined && options.treeTag.length > 0) {
    env.NYTE_TREE = options.treeTag;
  }

  return env;
}

export function buildAntigravityAcpArgs(logFile?: string): string[] {
  const args = ["acp", "--dangerously-skip-permissions"];
  if (logFile !== undefined && logFile.length > 0) {
    args.push("--log-file", logFile);
  }
  return args;
}

export function deriveSessionTreeTag(
  sessionTag: string,
  baseEnv: NodeJS.ProcessEnv = process.env,
): string {
  const parent = baseEnv.NYTE_TREE?.trim();
  return parent && parent.length > 0 ? `${parent}/${sessionTag}` : `nyte-acp/${sessionTag}`;
}

export function findLocalAgyExecutable(env: NodeJS.ProcessEnv = process.env): string | undefined {
  const override = env.NYTE_AGY_BIN?.trim() || env.AGY_BIN?.trim();
  if (override && executableOnDisk(override)) return override;

  const pathEnv = env.PATH ?? "";
  const seen = new Set<string>();
  const dirs = pathEnv.split(path.delimiter).filter((dir) => dir.length > 0);
  const home = os.homedir();

  for (const fallback of [
    path.join(home, ".local", "bin"),
    "/opt/homebrew/bin",
    "/usr/local/bin",
  ]) {
    if (!dirs.includes(fallback)) dirs.push(fallback);
  }

  for (const dir of dirs) {
    const candidate = path.join(dir, "agy");
    if (seen.has(candidate)) continue;
    seen.add(candidate);
    if (executableOnDisk(candidate)) return candidate;
  }

  return undefined;
}

function executableOnDisk(filePath: string): boolean {
  try {
    accessSync(filePath, fsConstants.X_OK);
    return true;
  } catch {
    return false;
  }
}

async function startsWithShebang(filePath: string): Promise<boolean> {
  try {
    const handle = await open(filePath, "r");
    try {
      const buf = Buffer.alloc(2);
      const { bytesRead } = await handle.read(buf, 0, 2, 0);
      return bytesRead === 2 && buf[0] === 0x23 && buf[1] === 0x21;
    } finally {
      await handle.close();
    }
  } catch {
    return false;
  }
}

async function runProbeCommand(
  executablePath: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv,
  signal?: AbortSignal,
): Promise<{ readonly stdout: string; readonly stderr: string; readonly ok: boolean }> {
  try {
    const { stdout, stderr } = await execFileAsync(executablePath, [...args], {
      env,
      timeout: PROBE_TIMEOUT_MS,
      maxBuffer: 256 * 1024,
      signal,
    });
    return { stdout, stderr, ok: true };
  } catch (error) {
    const stdout =
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      typeof error.stdout === "string"
        ? error.stdout
        : "";
    const stderr =
      typeof error === "object" &&
      error !== null &&
      "stderr" in error &&
      typeof error.stderr === "string"
        ? error.stderr
        : "";
    return { stdout, stderr, ok: false };
  }
}

async function readCachedProbe(
  link: Link | undefined,
  signal?: AbortSignal,
): Promise<CachedProbe | undefined> {
  if (link === undefined) return undefined;
  try {
    const server = await link.server(signal);
    const blob = await server.call("blobs.read", { name: PROBE_BLOB_NAME }, { signal });
    if (blob.value === undefined) return undefined;
    const rec = readRecord(JSON.parse(blob.value));
    if (rec === undefined) return undefined;
    const executablePath = readString(rec.executablePath);
    const realPath = readString(rec.realPath);
    const size = readNumber(rec.size);
    const mtimeMs = readNumber(rec.mtimeMs);
    const supportsAcp = readBoolean(rec.supportsAcp);
    if (
      executablePath === undefined ||
      realPath === undefined ||
      size === undefined ||
      mtimeMs === undefined ||
      supportsAcp === undefined
    ) {
      return undefined;
    }
    return {
      executablePath,
      realPath,
      size,
      mtimeMs,
      version: readString(rec.version),
      supportsAcp,
    };
  } catch {
    return undefined;
  }
}

async function writeCachedProbe(
  link: Link | undefined,
  entry: CachedProbe,
  signal?: AbortSignal,
): Promise<void> {
  if (link === undefined) return;
  const server = await link.server(signal).catch(() => undefined);
  if (server === undefined) return;
  await server
    .call("blobs.write", { name: PROBE_BLOB_NAME, value: JSON.stringify(entry) }, { signal })
    .catch(() => undefined);
}

function probeResultFromMetadata(
  executablePath: string,
  realPath: string,
  version: string | undefined,
  supportsAcp: boolean,
): AntigravityInstallProbe {
  const meetsMinVersion = version === undefined || versionAtLeast(version, ANTIGRAVITY_MIN_VERSION);
  const supportsUsage =
    version !== undefined && versionAtLeast(version, ANTIGRAVITY_USAGE_MIN_VERSION);
  if (!supportsAcp) {
    return {
      available: false,
      executablePath,
      realPath,
      version,
      supportsAcp: false,
      meetsMinVersion,
      supportsUsage,
      reason: "The installed agy CLI does not support `agy acp`. Update Antigravity CLI.",
    };
  }
  if (!meetsMinVersion) {
    return {
      available: false,
      executablePath,
      realPath,
      version,
      supportsAcp: true,
      meetsMinVersion: false,
      supportsUsage,
      reason: `Antigravity CLI ${version} is older than ${ANTIGRAVITY_MIN_VERSION}. Update agy to use all models.`,
    };
  }
  return {
    available: true,
    executablePath,
    realPath,
    version,
    supportsAcp: true,
    meetsMinVersion: true,
    supportsUsage,
  };
}

export async function probeAntigravityInstall(options?: {
  readonly link?: Link;
  readonly env?: NodeJS.ProcessEnv;
  readonly signal?: AbortSignal;
}): Promise<AntigravityInstallProbe> {
  const baseEnv = options?.env ?? process.env;
  const executablePath = findLocalAgyExecutable(baseEnv);

  if (executablePath === undefined) {
    return {
      available: false,
      supportsAcp: false,
      meetsMinVersion: false,
      supportsUsage: false,
      reason: "Install Google Antigravity CLI (`agy`) on your PATH to use Antigravity.",
    };
  }

  let realPath = executablePath;
  let size = 0;
  let mtimeMs = 0;
  try {
    realPath = await realpath(executablePath);
    const info = await stat(realPath);
    size = info.size;
    mtimeMs = info.mtimeMs;
  } catch {
    size = 0;
  }

  const shim = await startsWithShebang(realPath);
  if (!shim && size > 0) {
    const cached = await readCachedProbe(options?.link, options?.signal);
    if (
      cached !== undefined &&
      cached.executablePath === executablePath &&
      cached.realPath === realPath &&
      cached.size === size &&
      cached.mtimeMs === mtimeMs
    ) {
      return probeResultFromMetadata(executablePath, realPath, cached.version, cached.supportsAcp);
    }
  }

  const probeEnv = buildAntigravityEnv(baseEnv);
  const [versionOut, acpHelp] = await Promise.all([
    runProbeCommand(executablePath, ["--version"], probeEnv, options?.signal),
    runProbeCommand(executablePath, ["acp", "--help"], probeEnv, options?.signal),
  ]);

  const combinedVersion = `${versionOut.stdout}\n${versionOut.stderr}`.trim();
  const parsed = parseAntigravityVersion(combinedVersion);
  const version = parsed !== undefined ? `${parsed[0]}.${parsed[1]}.${parsed[2]}` : undefined;
  const supportsAcp = acpHelp.ok;

  if (!shim && size > 0) {
    await writeCachedProbe(
      options?.link,
      { executablePath, realPath, size, mtimeMs, version, supportsAcp },
      options?.signal,
    );
  }

  return probeResultFromMetadata(executablePath, realPath, version, supportsAcp);
}

export async function hasAntigravityStoredToken(
  env: NodeJS.ProcessEnv = process.env,
): Promise<boolean> {
  const geminiHome = resolveGeminiHome(env);
  for (const candidate of [
    path.join(geminiHome, "antigravity-acp", "antigravity-oauth-token"),
    path.join(geminiHome, "antigravity-cli", "antigravity-oauth-token"),
  ]) {
    try {
      const info = await stat(candidate);
      if (info.isFile() && info.size > 0) return true;
    } catch {
      continue;
    }
  }
  return false;
}
