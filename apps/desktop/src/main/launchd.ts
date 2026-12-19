import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { compareVersions } from "../shared/versions.ts";
import { nyteVersion } from "./native/cli.ts";
import type { ServerCommand } from "./server-process.ts";

export const LAUNCH_AGENT_LABEL = "ai.nyte.server";

export interface LaunchAgentConfig extends ServerCommand {
  /** Where launchd writes what `nyte server start` prints; the server logs to its own home. */
  readonly logPath: string;
}

export interface InstallLaunchAgentInput extends LaunchAgentConfig {
  /**
   * The version of `input.nyte`, as `nyte --version` prints it. An installed agent that runs a
   * newer `nyte` is kept.
   */
  readonly version: string;
  readonly homeDir?: string;
}

function escapeXml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&apos;");
}

export function launchAgentPath(homeDir = homedir()): string {
  return join(homeDir, "Library", "LaunchAgents", `${LAUNCH_AGENT_LABEL}.plist`);
}

/**
 * The login agent that starts the server once the owner logs in, as the old app's host agent did,
 * so the phone and the terminal reach it before Nyte is opened. It runs `nyte server start`, the
 * command the app itself runs: it starts the server in the background when it isn't running and
 * leaves a running one alone, so the agent and the app never start two. The server runs in a
 * session of its own and outlives the agent, which `AbandonProcessGroup` keeps launchd from ending.
 */
export function buildLaunchAgentPlist(input: LaunchAgentConfig): string {
  const args = [input.nyte, "server", "start", "--home", input.nyteHome, "--node", input.node]
    .map((entry) => `    <string>${escapeXml(entry)}</string>`)
    .join("\n");

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    "<dict>",
    "  <key>Label</key>",
    `  <string>${escapeXml(LAUNCH_AGENT_LABEL)}</string>`,
    "  <key>ProgramArguments</key>",
    "  <array>",
    args,
    "  </array>",
    "  <key>EnvironmentVariables</key>",
    "  <dict>",
    "    <key>NYTE_HOME</key>",
    `    <string>${escapeXml(input.nyteHome)}</string>`,
    "  </dict>",
    "  <key>RunAtLoad</key>",
    "  <true/>",
    "  <key>AbandonProcessGroup</key>",
    "  <true/>",
    "  <key>StandardOutPath</key>",
    `  <string>${escapeXml(input.logPath)}</string>`,
    "  <key>StandardErrorPath</key>",
    `  <string>${escapeXml(input.logPath)}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

function installed(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function unescapeXml(value: string): string {
  return value
    .replaceAll("&apos;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&gt;", ">")
    .replaceAll("&lt;", "<")
    .replaceAll("&amp;", "&");
}

/**
 * Returns the path of the `nyte` that the installed login agent runs. Returns `undefined` when no
 * agent is installed or its plist names no program.
 */
export function launchAgentNyte(homeDir = homedir()): string | undefined {
  const plist = installed(launchAgentPath(homeDir));
  const program = plist === undefined ? null : /<array>\s*<string>([^<]*)<\/string>/u.exec(plist);

  return program?.[1] === undefined ? undefined : unescapeXml(program[1]);
}

/**
 * Writes the login agent for `input`, replacing one written for another `nyte`, Electron or home.
 * An agent that runs a newer `nyte` than `input.version` is kept, so launching an older copy of the
 * app doesn't take the login agent back. An agent that already matches isn't touched, so macOS
 * doesn't report it as a new login item on every launch. Resolves to whether it wrote the agent.
 */
export async function installLaunchAgent(input: InstallLaunchAgentInput): Promise<boolean> {
  const path = launchAgentPath(input.homeDir);
  const plist = buildLaunchAgentPlist(input);

  if (installed(path) === plist) return false;

  const current = launchAgentNyte(input.homeDir);
  const currentVersion = current === undefined ? undefined : await nyteVersion(current);

  if (currentVersion !== undefined && (compareVersions(currentVersion, input.version) ?? 0) > 0) {
    return false;
  }

  const temporaryPath = `${path}.tmp-${String(process.pid)}`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(temporaryPath, plist, "utf8");
  renameSync(temporaryPath, path);

  return true;
}
