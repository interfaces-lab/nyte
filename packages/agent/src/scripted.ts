import { randomUUIDv7 } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import type { Engine } from "./manager.ts";
import type { Listed } from "./providers/provider.ts";
import { RunFailure } from "./run-failure.ts";
import { asked, joinText } from "./turn.ts";
import type { Turn } from "./turn.ts";
import type {
  ChatsEntry,
  ChatsLiveKind,
  ChatsMessage,
  ChatsPart,
  StoreFailure,
} from "@nyte-ai/sdk/server";

/**
 * The scripted engine as a provider with one model, `scripted/scripted`: a chat on it is answered
 * by the scripted engine. It is for tests only and is no kind, so it is published without one,
 * and only by a worker that runs for a test.
 */
export const SCRIPTED_PROVIDER: Listed = {
  id: "scripted",
  name: "Scripted",
  configured: true,
  sign_in: [],
  accounts: [],
  models: [{ id: "scripted", name: "Scripted", context_window: 128_000, max_tokens: 16_384 }],
};

export interface ScriptedOptions {
  /**
   * The pause after each streamed word, so watchers can see text arrive. Without it, text streams
   * as fast as the server takes it.
   */
  readonly wordDelayMs?: number;
}

interface Script {
  readonly turn: Turn;
  readonly signal: AbortSignal;
  readonly wordDelayMs: number;
  linesLeft: string[];
  thinkingForNextMessage: ChatsPart[];
  started?: string;
}

/**
 * A deterministic engine that needs no model. It acts out the lines of the latest user message, or,
 * when its first line is no command below, plays a model answering it: it thinks, looks around, runs
 * the tests, writes a note, asks, or fails, as the message's words ask, and then replies. Lines steered in meanwhile go ahead of the lines left, and a
 * report from a delegated chat is said, not acted out. Tests and offline demos use it.
 *
 *     say TEXT             write TEXT, word by word; \n in TEXT is a line break
 *     think TEXT           think TEXT, which goes out with the next message
 *     run COMMAND          run COMMAND with the server's shell tool
 *     edit PATH | OLD | NEW
 *                          replace OLD with NEW in the file at PATH with the server's edit tool,
 *                          or make the file when OLD is empty; \n in OLD and NEW is a line break
 *     sleep SECONDS        wait
 *     fail TEXT            fail the run with TEXT; when its first word is a failure class, such as
 *                          auth or context_window, the run fails with that class and the rest
 *     ask TEXT | A | B     ask the owner TEXT with the options A and B, or for free text when no
 *                          option is given, and say the answer
 *     delegate A; B        hand the lines A and B to another agent and say its report
 *     background A; B      the same, without waiting for the report
 *     await                wait for the agent the last background line started, and say its report
 *     isolate A; B         as delegate, with the other agent in a copy of the folder
 *     retry N TEXT         fail N attempts with TEXT, as a busy provider does, waiting a second
 *                          after each, then go on
 */
export function scriptedEngine(options: ScriptedOptions = {}): Engine {
  return {
    name: "scripted",
    answers: (model) => model.provider === SCRIPTED_PROVIDER.id,

    async run(turn, signal) {
      if (turn.compaction !== undefined) {
        await turn.compact(`The chat so far, ${turn.history.length} entries, summarized.`);

        return;
      }

      const script: Script = {
        turn,
        signal,
        wordDelayMs: options.wordDelayMs ?? 0,
        linesLeft: userLines(asked(turn)),
        thinkingForNextMessage: [],
      };

      for (;;) {
        const line = script.linesLeft.shift();

        if (line === undefined) break;
        await act(script, line);

        const steered = userLines(await turn.take());

        script.linesLeft.unshift(...steered);
      }

      if (script.thinkingForNextMessage.length > 0) {
        await turn.append(script.thinkingForNextMessage);
      }
    },
  };
}

async function act(script: Script, line: string): Promise<void> {
  const space = line.indexOf(" ");
  const verb = space < 0 ? line : line.slice(0, space);
  const rest = space < 0 ? "" : line.slice(space + 1).trim();

  switch (verb) {
    case "say":
      return say(script, rest.replaceAll(String.raw`\n`, "\n"));
    case "think":
      await stream(script, "thinking", rest);
      script.thinkingForNextMessage.push({ type: "thinking", text: rest });

      return;
    case "run":
      return call(script, "shell", { command: rest }, rest);
    case "edit":
      return edit(script, rest);
    case "ask":
      return ask(script, rest);
    case "delegate":
    case "background":
    case "isolate": {
      const input = {
        task: rest.replaceAll("; ", "\n"),
        background: verb === "background" ? true : undefined,
        isolated: verb === "isolate" ? true : undefined,
      };

      return call(script, "delegate", input, verb);
    }
    case "await":
      return script.started === undefined
        ? say(script, "Can't await: no background line has started an agent.")
        : call(script, "await", { chat: script.started }, `await ${script.started}`);
    case "retry":
      return retry(script, rest);
    case "sleep":
      return pause(script, rest);
    case "fail":
      return fail(rest);
    default:
      return improvise(script, line);
  }
}

const FAILURES: readonly StoreFailure[] = [
  "rate_limit",
  "auth",
  "quota",
  "context_window",
  "overloaded",
  "network",
  "aborted",
  "provider",
  "runner",
];

function fail(text: string): never {
  const [first = "", ...rest] = text.split(" ");
  const failure = FAILURES.find((known) => known === first);

  if (failure === undefined) throw new Error(text);

  throw new RunFailure(failure, rest.join(" "));
}

const VERBS = new Set([
  "say",
  "think",
  "run",
  "edit",
  "ask",
  "delegate",
  "background",
  "isolate",
  "await",
  "retry",
  "sleep",
  "fail",
]);

async function improvise(script: Script, text: string): Promise<void> {
  const words = text.toLowerCase();
  const gist = text.split(/\s+/).slice(0, 12).join(" ").replaceAll("|", "/");

  await act(
    script,
    `think The message: "${gist}" Work out what it needs, do it, and keep the answer short.`,
  );

  if (/\b(fail|break|crash)\b/.test(words)) {
    throw new Error("It broke on purpose, as the message asked.");
  }

  if (/\b(status|diff|changed)\b/.test(words)) await act(script, "run git status --short");
  else if (/\b(look|list|show|files|check)\b/.test(words)) await act(script, "run ls -a");

  if (/\b(tests?|build)\b/.test(words)) {
    await act(script, String.raw`run printf 'ok  12 tests passed\n'`);
  }

  if (/\b(write|note|notes|save|create)\b/.test(words)) {
    await act(
      script,
      String.raw`edit notes-${String(script.turn.history.length)}.md |  | # Notes\n\n- ` + gist,
    );
  }

  if (text.trim().endsWith("?") && /\b(should|which|ship|ok)\b/.test(words)) {
    await act(script, "ask Go ahead with it? | Yes | Not yet");
  }

  await say(
    script,
    [
      `You said: ${text}`,
      "",
      "Done, as far as a scripted model can:",
      "",
      "- nothing else in the folder needed to change",
      "- edit this message, or press `esc` twice, to try it another way",
    ].join("\n"),
  );
}

async function say(script: Script, text: string): Promise<void> {
  await stream(script, "text", text);
  await script.turn.append(message(script, { type: "text", text }));
}

async function call(
  script: Script,
  tool: string,
  input: Record<string, unknown>,
  what: string,
): Promise<void> {
  const id = `call_${randomUUIDv7()}`;

  await script.turn.append(message(script, { type: "tool_call", id, name: tool, input }));
  const result = await script.turn.callTool(id);

  if (what === "background") script.started = /chat_[0-9a-f-]+/u.exec(joinText(result))?.[0];
  await say(script, summary(what, result));
}

const RETRY_MS = 1000;

async function retry(script: Script, line: string): Promise<void> {
  const space = line.indexOf(" ");
  const attempts = Number(space < 0 ? line : line.slice(0, space));
  const reason = space < 0 ? "" : line.slice(space + 1).trim();

  if (!Number.isInteger(attempts) || attempts < 1 || reason === "") {
    return say(script, `Can't retry ${JSON.stringify(line)}: write retry N TEXT.`);
  }

  for (let attempt = 1; attempt <= attempts; attempt++) {
    script.turn.retrying(attempt, RETRY_MS, reason);
    await sleep(RETRY_MS, undefined, { signal: script.signal });
  }
}

async function edit(script: Script, line: string): Promise<void> {
  const fields = line.split("|");
  const [path, old, text] = fields.map((field) => field.trim().replaceAll(String.raw`\n`, "\n"));

  if (fields.length !== 3 || path === undefined || old === undefined || text === undefined) {
    return say(script, `Can't edit ${JSON.stringify(line)}: write edit PATH | OLD | NEW.`);
  }

  const input = { path, old: old === "" ? undefined : old, new: text };

  return call(script, "edit", input, `edit ${path}`);
}

async function ask(script: Script, line: string): Promise<void> {
  const [question = "", ...labels] = line.split("|").map((field) => field.trim());
  const actions = labels.map((label) => ({ id: label, label }));
  const answer = await script.turn.ask(question, actions.length > 0 ? actions : undefined);

  await say(script, `You answered: ${answer.action ?? answer.text ?? ""}`);
}

async function pause(script: Script, seconds: string): Promise<void> {
  const wait = seconds === "" ? Number.NaN : Number(seconds);

  if (!Number.isFinite(wait) || wait < 0) {
    return say(script, `Can't sleep for ${JSON.stringify(seconds)}: give a number of seconds.`);
  }

  await sleep(wait * 1000, undefined, { signal: script.signal });
}

async function stream(script: Script, kind: ChatsLiveKind, text: string): Promise<void> {
  const item = `${kind}_${randomUUIDv7()}`;

  for (const [index, word] of text.split(/\s+/).filter(Boolean).entries()) {
    script.turn.progress(item, kind, index > 0 ? ` ${word}` : word);

    if (script.wordDelayMs > 0) {
      await sleep(script.wordDelayMs, undefined, { signal: script.signal });
    }
  }

  script.signal.throwIfAborted();
}

function message(script: Script, part: ChatsPart): ChatsPart[] {
  const parts = [...script.thinkingForNextMessage, part];
  script.thinkingForNextMessage = [];

  return parts;
}

function summary(command: string, result: ChatsMessage): string {
  const lines = joinText(result).trim().split("\n");

  if (result.outcome !== "ok") return `${quoted(command)} failed: ${lines.at(-1)}`;

  return lines[0] === ""
    ? `Ran ${quoted(command)}: no output.`
    : `Ran ${quoted(command)}: ${lines[0]}`;
}

function quoted(text: string): string {
  return /[`\n\r]/.test(text) ? JSON.stringify(text) : `\`${text}\``;
}

function userLines(entries: readonly ChatsEntry[]): string[] {
  return entries.flatMap((entry) => {
    if (entry.message.role !== "user") return [];
    const text = joinText(entry.message);

    if (entry.message.from !== undefined) {
      return [`say Report received: ${text.trim().replaceAll("\n", " ")}`];
    }

    const lines = text
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line !== "");
    const verb = lines[0]?.split(" ")[0] ?? "";

    return VERBS.has(verb) || lines.length === 0 ? lines : [lines.join(" ")];
  });
}
