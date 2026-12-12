import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ShellLaunchAgentStatus } from "../shared/bridge-contract.ts";
import type { ServerCommand } from "./server-process.ts";

export const LAUNCH_AGENT_LABEL = "ai.nyte.server";

export interface LaunchAgentConfig extends ServerCommand {
  /** Where launchd writes what `nyte server start` prints; the server logs to its own home. */
  readonly logPath: string;
}

export interface InstallLaunchAgentInput extends LaunchAgentConfig {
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

export function getLaunchAgentStatus(homeDir?: string): ShellLaunchAgentStatus {
  const path = launchAgentPath(homeDir);

  return { installed: existsSync(path), path };
}

function installed(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

/**
 * Writes the login agent for `input`, replacing one written for another `nyte`, Electron or home.
 * An agent that already matches isn't touched, so macOS doesn't report it as a new login item on
 * every launch. Answers whether it wrote one.
 */
export function installLaunchAgent(input: InstallLaunchAgentInput): boolean {
  const path = launchAgentPath(input.homeDir);
  const plist = buildLaunchAgentPlist(input);

  if (installed(path) === plist) return false;

  const temporaryPath = `${path}.tmp-${String(process.pid)}`;

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(temporaryPath, plist, "utf8");
  renameSync(temporaryPath, path);

  return true;
}

export function uninstallLaunchAgent(homeDir?: string): ShellLaunchAgentStatus {
  const path = launchAgentPath(homeDir);

  if (existsSync(path)) unlinkSync(path);

  return { installed: false, path };
}
