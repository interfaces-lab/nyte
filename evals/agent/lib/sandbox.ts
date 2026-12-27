import { homedir } from "node:os";
import path from "node:path";

const READ_ONLY = ["Developer", ".nyte", ".nyte-dev", ".agents", "Desktop", "Documents"];

const PROFILE = [
  "(version 1)",
  "(allow default)",
  `(deny file-write* ${READ_ONLY.map((name) => `(subpath "${path.join(homedir(), name)}")`).join(" ")})`,
  "(deny signal)",
  "(allow signal (target same-sandbox))",
  '(allow process-exec (with no-sandbox) (literal "/bin/ps"))',
].join("\n");

const CACHES = [
  "Library/Caches",
  "Library/pnpm",
  ".cache",
  ".npm",
  ".claude",
  ".claude.json",
  "go",
];

const OUTWARD_COMMANDS = [
  "launchctl",
  "osascript",
  "open",
  "ssh",
  "scp",
  "rsync",
  "gh",
  "git-remote-https?",
  "xcrun",
  "xcodebuild",
  "devicectl",
  "simctl",
  "vercel",
  "vc",
  "nyte",
];

const REPLAY_PROFILE = [
  PROFILE,
  `(deny file-write* (subpath "/Applications") (require-all (subpath "${homedir()}") ${CACHES.map((name) => `(require-not (subpath "${path.join(homedir(), name)}"))`).join(" ")}))`,
  `(deny process-exec (require-all (regex #"/(${OUTWARD_COMMANDS.join("|")})$") (require-not (subpath "/private/tmp/w"))))`,
  `(deny network-outbound (remote unix-socket (subpath "${path.join(homedir(), ".nyte")}")))`,
].join("\n");

/** Wraps a command so it can't write to the user's own folders or signal the user's processes. */
export function sandboxed(command: string, args: readonly string[]): string[] {
  return ["/usr/bin/sandbox-exec", "-p", PROFILE, command, ...args];
}

/** Wraps the tools of a replay, whose history names the user's real apps, devices and remotes, so they reach none of them. */
export function sandboxedReplay(command: string, args: readonly string[]): string[] {
  return ["/usr/bin/sandbox-exec", "-p", REPLAY_PROFILE, command, ...args];
}
