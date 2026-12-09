import process from "node:process";
import { PassThrough } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import { INTERACTIONS } from "../e2e/interactions.ts";
import { play } from "../e2e/qa.ts";
import type { Watch } from "../e2e/qa.ts";
import { startStack } from "../e2e/stack.ts";

const USAGE = `Usage: pnpm qa:show [--step] [--delay <ms>] [<name>...]

Plays the interactions \`pnpm e2e\` tests on the real TUI, full screen in this terminal.
Your keys don't reach the app. Ctrl+C stops the show.

  <name>         play only the interactions whose name holds this text
  --step         wait for Enter or Space after each step
  --delay <ms>   how long each step stays on screen (default 500)
`;

interface Options {
  readonly step: boolean;
  readonly delay: number;
  readonly names: readonly string[];
}

function parse(argv: readonly string[]): Options {
  let step = false;
  let delay = 500;
  const names: string[] = [];

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? "";

    if (arg === "--help" || arg === "-h") {
      process.stdout.write(USAGE);
      process.exit(0);
    }

    if (arg === "--step") step = true;
    else if (arg === "--delay") {
      delay = Number(argv[index + 1]);
      index += 1;

      if (!Number.isFinite(delay) || delay < 0) {
        process.stderr.write(`--delay takes milliseconds, not ${JSON.stringify(argv[index])}\n`);
        process.exit(2);
      }
    } else names.push(arg.toLowerCase());
  }

  return { step, delay, names };
}

const ESC = "\u001B";
const CTRL_C = "\u0003";
const KEY_FINALS = "ABCDEFHIOPQSu~";

function sequence(text: string): { readonly params: string; readonly final: string } | null {
  if (!text.startsWith(`${ESC}[`) || text.length < 3) return null;

  return { params: text.slice(2, -1), final: text.slice(-1) };
}

function pressed(text: string, code: string): boolean {
  const csi = sequence(text);

  return (
    csi !== null &&
    csi.final === "u" &&
    (csi.params === code ||
      csi.params.startsWith(`${code}:1`) ||
      csi.params.startsWith(`${code}:2`))
  );
}

function typedByPerson(text: string): boolean {
  if (!text.includes(ESC) || text === ESC) return true;
  if (text.length === 2) return !"[]P_".includes(text.charAt(1));
  if (text.startsWith(`${ESC}O`)) return text.length === 3;

  const csi = sequence(text);

  return (
    csi !== null &&
    (csi.params.startsWith("<") ||
      (/^[\d;:]*$/u.test(csi.params) && KEY_FINALS.includes(csi.final)))
  );
}

function takesTerminalInput(stream: object): stream is NodeJS.ReadStream {
  return "isTTY" in stream && "setRawMode" in stream;
}

const options = parse(process.argv.slice(2));
const chosen = INTERACTIONS.filter(
  (interaction) =>
    options.names.length === 0 ||
    options.names.some((name) => interaction.name.toLowerCase().includes(name)),
);

if (chosen.length === 0) {
  process.stderr.write(`No interaction's name holds ${options.names.join(" or ")}.\n`);
  process.exit(2);
}

if (!process.stdin.isTTY || !process.stdout.isTTY) {
  process.stderr.write("qa:show draws the TUI in this terminal, so it needs one.\n");
  process.exit(2);
}

const stopping = new AbortController();
const stop = (): void => stopping.abort();

process.on("SIGINT", stop);
process.on("SIGTERM", stop);
process.on("SIGHUP", stop);

const answers = Object.assign(new PassThrough(), {
  isTTY: true,
  isRaw: true,
  setRawMode: () => answers,
});

if (!takesTerminalInput(answers)) {
  throw new Error("The renderer's input is missing isTTY or setRawMode.");
}

const input = answers;

let next: (() => void) | null = null;

function route(chunk: Buffer): void {
  const text = chunk.toString("utf8");

  const advancing =
    text === "\r" ||
    text === " " ||
    ["13", "32", "13;1", "32;1"].some((code) => pressed(text, code));

  if (text.includes(CTRL_C) || pressed(text, "99;5")) stop();
  else if (advancing) next?.();
  else if (!typedByPerson(text)) input.write(chunk);
}

function nextKey(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = (): void => reject(signal.reason);

    signal.addEventListener("abort", abort, { once: true });
    next = () => {
      next = null;
      signal.removeEventListener("abort", abort);
      resolve();
    };
  });
}

process.stderr.write("Building the server and starting it with the engine…\n");
const stack = await startStack();
const failed: { readonly name: string; readonly message: string }[] = [];
let played = 0;

process.stdin.setRawMode(true);
process.stdin.on("data", route);
process.stdin.resume();

try {
  for (const [index, interaction] of chosen.entries()) {
    if (stopping.signal.aborted) break;

    const heading = `QA ${String(index + 1)}/${String(chosen.length)} · ${interaction.name}`;

    process.stdout.write(`${heading}\n`);

    const watch: Watch = async (step, tui) => {
      tui.renderer.setTerminalTitle(`${heading} · ${step}`);

      if (options.step) await nextKey(stopping.signal);
      else await sleep(options.delay, undefined, { signal: stopping.signal });
    };

    try {
      await play(stack, interaction, {
        screen: { kind: "terminal", input },
        watch,
        signal: stopping.signal,
      });
      played += 1;
      process.stdout.write(`  ✓\n`);
    } catch (cause) {
      if (stopping.signal.aborted) break;

      const message = cause instanceof Error ? cause.message : String(cause);

      played += 1;
      failed.push({ name: interaction.name, message });
      process.stdout.write(`  ✗ ${message.split("\n")[0] ?? ""}\n`);
    }
  }
} finally {
  process.stdin.off("data", route);
  process.stdin.setRawMode(false);
  process.stdin.pause();
  await stack.stop();
}

for (const { name, message } of failed) process.stdout.write(`\n✗ ${name}\n${message}\n`);

if (stopping.signal.aborted) {
  process.stdout.write(`Stopped after ${String(played)} of ${String(chosen.length)}.\n`);
  process.exitCode = 130;
} else {
  process.stdout.write(
    failed.length === 0
      ? `✓ ${String(chosen.length)} interactions played\n`
      : `✗ ${String(failed.length)} of ${String(chosen.length)} failed\n`,
  );
  process.exitCode = failed.length === 0 ? 0 : 1;
}
