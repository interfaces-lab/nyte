import { existsSync, mkdirSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ShellLaunchAgentStatus } from "../shared/bridge-contract.ts";

export const LAUNCH_AGENT_LABEL = "ai.nyte.server";

export interface LaunchAgentConfig {
  readonly executable: string;
  readonly nyteHome: string;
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

export function buildLaunchAgentPlist(input: LaunchAgentConfig): string {
  const args = [input.executable, "server", "run", "--home", input.nyteHome]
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
    "  <key>KeepAlive</key>",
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

export function installLaunchAgent(input: InstallLaunchAgentInput): ShellLaunchAgentStatus {
  const path = launchAgentPath(input.homeDir);
  const temporaryPath = `${path}.tmp-${process.pid}`;
  const plist = buildLaunchAgentPlist({
    executable: input.executable,
    nyteHome: input.nyteHome,
    logPath: input.logPath,
  });

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(temporaryPath, plist, "utf8");
  renameSync(temporaryPath, path);

  return { installed: true, path };
}

export function uninstallLaunchAgent(homeDir?: string): ShellLaunchAgentStatus {
  const path = launchAgentPath(homeDir);

  if (existsSync(path)) unlinkSync(path);

  return { installed: false, path };
}
