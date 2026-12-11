import type {
  ActivityRecord,
  ChatsReply,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
  IdEntry,
  IdRun,
  Server,
} from "@nyte-ai/sdk/server";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { connect, ServerError } from "@nyte-ai/sdk/server";
import { CliError } from "./cli/errors.ts";
import type { NextStep } from "./cli/errors.ts";
import type { Mode } from "./cli/mode.ts";
import { nextJson, paint, printable } from "./cli/report.ts";
import type { Flags } from "./flags.ts";
import { encode } from "./lib/program-status.ts";
import type { ProgramState } from "./lib/program-status.ts";
import { applyChatEvent, choices, entryText } from "./model/chat.ts";
import type { ChatView } from "./model/chat.ts";
import { dialer, reachServer } from "./server/endpoint.ts";
import type { Endpoint } from "./server/endpoint.ts";

interface PrintOptions {
  readonly flags: Flags;
  readonly endpoint: Endpoint;
  readonly mode: Mode;
  readonly cwd: string;
  readonly signal: AbortSignal;
}

const ENDED: ReadonlySet<string> = new Set(["completed", "failed", "stopped"]);

function refused(cause: unknown, chat: string): CliError {
  if (cause instanceof CliError) return cause;

  if (cause instanceof ServerError && cause.code === "not_found") {
    return new CliError("not_found", `Couldn't find the chat ${chat}.`, {
      next: [{ label: "List your chats", argv: ["nyte", "api", "call", "chats.list"] }],
    });
  }

  return new CliError("failed", cause instanceof Error ? cause.message : String(cause));
}

async function readPrompt(flags: Flags, mode: Mode): Promise<string> {
  const words = flags.prompt.join(" ");
  let piped = "";

  if (flags.prompt.length === 0 && !mode.tty.stdin) {
    for await (const chunk of process.stdin) piped += String(chunk);
  }
  const prompt = words === "" ? piped.replace(/\n$/u, "") : words;

  if (prompt.trim() === "") {
    throw new CliError("missing_input", "Can't send an empty prompt.", {
      next: [{ label: "Pass the prompt", argv: ["nyte", "--print", "<PROMPT>"] }],
    });
  }

  return prompt;
}

async function targetChat(server: Server, options: PrintOptions): Promise<IdChat> {
  const { flags } = options;

  if (flags.target.kind === "chat") return flags.target.id;

  if (flags.target.kind === "latest") {
    const { chats } = await server.call("chats.list", {});
    const latest = chats.find((row) => row.parent === undefined);

    if (latest === undefined) {
      throw new CliError("not_found", "Can't continue the latest chat. There are no chats yet.", {
        next: [{ label: "Start one", argv: ["nyte", "--print", "<PROMPT>"] }],
      });
    }

    return latest.id;
  }
  const chat: IdChat = `chat_${crypto.randomUUID()}`;

  await server.call("chats.create", {
    id: chat,
    folder: options.cwd,
    ...(flags.model === undefined ? {} : { model: flags.model }),
    ...(flags.thinking === undefined ? {} : { thinking: flags.thinking }),
  });

  return chat;
}

function secretName(question: ActivityRecord): string {
  const title = question.title ?? "";

  return title === "" ? "a secret" : printable(title);
}

async function readHidden(prompt: string): Promise<string | null> {
  const input = process.stdin;

  process.stderr.write(prompt);
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.resume();

  try {
    return await new Promise<string | null>((resolve) => {
      const characters: string[] = [];
      const typed = (chunk: string): void => {
        if (chunk.startsWith("\u001B")) return;

        for (const character of chunk) {
          const value = characters.join("");

          if (
            character === "\u0003" ||
            ((character === "\r" || character === "\n") && value.trim() !== "")
          ) {
            input.off("data", typed);

            if (character === "\u0003") process.kill(process.pid, "SIGINT");
            resolve(character === "\u0003" ? null : value);
            break;
          }

          if (character === "\u007F" || character === "\b") characters.pop();
          else if (character === "\u0015") characters.length = 0;
          else if (character >= " ") characters.push(character);
        }
      };

      input.on("data", typed);
    });
  } finally {
    input.setRawMode(false);
    input.pause();
    process.stderr.write("\n");
  }
}

async function askSecret(question: ActivityRecord): Promise<{ readonly text: string } | null> {
  process.stderr.write(`? The run asks for ${secretName(question)}.\n`);

  if ((question.msg ?? "") !== "") process.stderr.write(`  ${printable(question.msg ?? "")}\n`);
  const value = await readHidden("  Value (hidden): ");

  return value === null ? null : { text: value };
}

async function ask(
  question: ActivityRecord,
): Promise<{ readonly action: string } | { readonly text: string }> {
  const options = choices(question);
  const prompt = createInterface({ input: process.stdin, output: process.stderr });

  try {
    process.stderr.write(`? ${printable(question.msg ?? "")}\n`);

    for (const [index, option] of (options ?? []).entries()) {
      process.stderr.write(`  ${String(index + 1)}. ${printable(option.label)}\n`);
    }

    for (;;) {
      const typed = (await prompt.question(options === null ? "  Answer: " : "  Number: ")).trim();
      const picked = options?.[Number(typed) - 1];

      if (options === null && typed !== "") return { text: typed };

      if (picked !== undefined) return { action: picked.id };
    }
  } finally {
    prompt.close();
  }
}

async function readWork(
  server: Server,
  chat: IdChat,
  turn: IdEntry,
): Promise<readonly ChatsStep[]> {
  const pages: (readonly ChatsStep[])[] = [];
  let before: string | undefined;

  do {
    const page = await server.call(
      "work.list",
      before === undefined ? { chat, turn } : { chat, turn, before },
    );
    pages.unshift(page.steps ?? []);
    before = page.earlier;
  } while (before !== undefined);

  return pages.flat();
}

async function stepText(server: Server, chat: IdChat, step: ChatsStep): Promise<string> {
  if (step.clipped === undefined) return step.text ?? "";
  const read = await server.call("entries.read", { chat, entry: step.entry });
  const part = Number(step.key.slice(step.key.lastIndexOf(":") + 1));

  return read.entry.message.parts[part]?.text ?? step.text ?? "";
}

async function answerText(server: Server, chat: IdChat, answer: ChatsReply): Promise<string> {
  if (answer.clipped === undefined) return answer.text;
  const read = await server.call("entries.read", { chat, entry: answer.id });

  return entryText(read.entry);
}

function out(document: object | string): void {
  process.stdout.write(typeof document === "string" ? document : `${JSON.stringify(document)}\n`);
}

function report(status: ProgramState): void {
  if (process.stderr.isTTY) process.stderr.write(encode({ ...status, title: null }));
}

/** Sends one prompt and prints what the run it joins writes, until that run ends. Answers with the exit code. */
export async function printRun(options: PrintOptions): Promise<number> {
  const { flags, mode } = options;
  const prompt = await readPrompt(flags, mode);
  await reachServer(options.endpoint, process.env);
  const server = connect(dialer(options.endpoint)());

  try {
    const chat = await targetChat(server, options);
    const sent: IdEntry = `entry_${crypto.randomUUID()}`;
    const open: NextStep = { label: "Open the chat", argv: ["nyte", "--chat", chat] };

    let view: ChatView | null = null;
    let mine: ChatsTurn | null = null;
    let ended: ChatsRunView | null = null;
    let followed: IdRun | null = null;
    let progress = "";

    let stopAsked = options.signal.aborted;
    const stopFollowed = (): void => {
      if (followed === null) return;
      void server.call("runs.stop", { chat, run: followed }).catch(() => undefined);
    };
    const stop = (): void => {
      stopAsked = true;
      stopFollowed();
    };

    options.signal.addEventListener("abort", stop, { once: true });

    const watching = new AbortController();
    const answered = new Set<string>();
    let records: readonly ActivityRecord[] = [];
    const blocked: CliError[] = [];
    let answering = Promise.resolve();

    const consider = (): void => {
      const question = records.find(
        (record) =>
          record.chat === chat &&
          record.run === followed &&
          record.state === "blocked" &&
          !answered.has(record.id),
      );

      if (question === undefined) return;
      answered.add(question.id);

      const secret = question.kind === "secret";
      const unmasked = secret && mode.interactive && typeof process.stdin.setRawMode !== "function";

      if (!mode.interactive || unmasked) {
        report({
          state: "blocked",
          kind: secret ? "auth" : "question",
          msg: question.msg ?? "Needs an answer",
        });

        if (flags.json) {
          out({ type: "result", outcome: "asked", chat, run: followed, next: nextJson([open]) });
        }

        const asked = secret
          ? `The run asks for ${secretName(question)}${unmasked ? ", which can't be typed here without showing it" : ""}.`
          : `The run asked: ${printable(question.msg ?? "")}`;

        blocked.push(
          new CliError("input_required", asked, {
            next: [{ label: "Answer in the chat", argv: open.argv }],
          }),
        );
        watching.abort();

        return;
      }

      answering = answering
        .then(async () => {
          const answer = secret ? await askSecret(question) : await ask(question);

          if (answer !== null) await server.call("activity.act", { id: question.id, ...answer });
        })
        .catch(() => undefined);
    };

    void (async () => {
      for await (const event of server.watch("activity.watch", {}, { signal: watching.signal })) {
        records = event.records;
        consider();
      }
    })().catch(() => undefined);

    await server
      .call("chats.send", {
        chat,
        id: sent,
        text: prompt,
        delivery: flags.queue ? "queue" : "steer",
      })
      .catch((cause: unknown) => {
        throw refused(cause, chat);
      });
    report({ state: "working", msg: "Working" });

    for await (const event of server.watch("turns.watch", { chat }, { signal: watching.signal })) {
      view = applyChatEvent(view, event);
      mine = view.turns.find((turn) => turn.id === sent) ?? mine;

      if (mine === null) continue;
      const turnRun = mine.run;
      const arrived = followed === null;
      followed = turnRun;
      if (arrived && stopAsked) stopFollowed();
      if (arrived) consider();
      const last = mine.work.last ?? "";

      if (!flags.json && last !== "" && last !== progress) {
        process.stderr.write(`  ${printable(last)}\n`);
        progress = last;
      }
      const run = view.runs.get(turnRun);

      if (run?.status !== undefined && ENDED.has(run.status)) {
        ended = run;
        break;
      }
    }

    options.signal.removeEventListener("abort", stop);
    watching.abort();

    const [asked] = blocked;

    if (asked !== undefined) throw asked;

    if (ended === null || ended.status === undefined || mine === null) {
      throw new CliError(
        "network_error",
        "The Nyte server closed the connection before the run ended.",
        { next: [open] },
      );
    }

    if (flags.json) {
      for (const step of await readWork(server, chat, mine.id)) {
        if (step.kind === "tool") {
          out({
            type: "tool",
            name: step.name ?? "tool",
            outcome: step.outcome ?? (step.result === undefined ? "unknown" : "ok"),
          });
        }

        if (step.kind === "text") out({ type: "text", text: await stepText(server, chat, step) });
      }
      out({ type: "result", outcome: ended.status, chat, run: ended.id, next: nextJson([open]) });
    } else if (mine.answer !== undefined) {
      out(`${printable(await answerText(server, chat, mine.answer))}\n`);
    }

    if (ended.status === "failed") {
      report({ state: "error", msg: ended.error ?? "The run failed" });

      throw new CliError(
        "run_failed",
        `The run failed: ${printable(ended.error ?? "no reason given")}`,
        { next: [open] },
      );
    }

    if (ended.status === "stopped") {
      report({ state: "idle", msg: "Stopped" });

      throw new CliError(
        options.signal.aborted ? "canceled" : "run_stopped",
        "The run was stopped.",
        { next: [open] },
      );
    }
    report({ state: "done", msg: "Finished" });

    if (!flags.json && mode.stderr.rich) {
      process.stderr.write(
        `\n  Continue this chat:\n    ${paint(mode.stderr, "cyan", `nyte --chat ${chat}`)}\n`,
      );
    }

    return 0;
  } finally {
    server.close();
  }
}
