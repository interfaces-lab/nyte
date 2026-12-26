import type {
  ActivityRecord,
  ChatsReply,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
  IdEntry,
  IdRun,
  Result,
  Server,
} from "@nyte-ai/sdk/server";
import { homedir } from "node:os";
import process from "node:process";
import { createInterface } from "node:readline/promises";
import { ServerError } from "@nyte-ai/sdk/server";
import { entryText, heldSince, questionFields, runIsActive } from "@nyte-ai/sdk/view";
import { CliError, shellCommand } from "./cli/errors.ts";
import type { NextStep } from "./cli/errors.ts";
import type { Mode } from "./cli/mode.ts";
import { nextJson, paint, printable } from "./cli/report.ts";
import type { Flags } from "./flags.ts";
import { blockedKind, encode } from "./lib/program-status.ts";
import type { ProgramState } from "./lib/program-status.ts";
import { openReachableServer } from "./server/endpoint.ts";
import type { Endpoint } from "./server/endpoint.ts";
import { attachmentsFor, remoteUploader, startFolder } from "./server/remote-files.ts";
import type { Attachments } from "./server/remote-files.ts";

interface PrintOptions {
  readonly flags: Flags;
  readonly endpoint: Endpoint;
  readonly mode: Mode;
  readonly cwd: string;
  readonly signal: AbortSignal;
}

const MAX_PARALLEL_UPLOADS = 4;

function endpointArgs(flags: Flags): readonly string[] {
  if (flags.host !== undefined) return ["--host", flags.host];
  if (flags.hostUrl !== undefined) return ["--host-url", flags.hostUrl];
  if (flags.home !== undefined) return ["--home", flags.home];

  return [];
}

function formatCause(cause: unknown): string {
  return cause instanceof Error ? cause.message : String(cause);
}

function refused(cause: unknown, chat: string, signal?: AbortSignal): CliError {
  if (cause instanceof CliError) return cause;
  if (signal?.aborted === true) return new CliError("canceled", "Canceled.");

  if (cause instanceof ServerError && cause.code === "not_found") {
    return new CliError("not_found", `Couldn't find the chat ${chat}.`, {
      next: [{ label: "List your chats", argv: ["nyte", "api", "call", "chats.list"] }],
    });
  }

  return new CliError("failed", formatCause(cause));
}

async function mapConcurrent<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results: R[] = Array.from({ length: items.length });
  let next = 0;

  const run = async (): Promise<void> => {
    for (;;) {
      const index = next;

      next += 1;
      if (index >= items.length) return;
      const item = items[index];

      if (item !== undefined) results[index] = await worker(item);
    }
  };

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, run));

  return results;
}

async function readPrompt(flags: Flags, mode: Mode): Promise<string> {
  const words = flags.prompt.join(" ");
  let piped = "";

  if (flags.prompt.length === 0 && !mode.tty.stdin) {
    for await (const chunk of process.stdin.setEncoding("utf8")) piped += String(chunk);
  }
  const prompt = words === "" ? piped.replace(/\n$/u, "") : words;

  if (prompt.trim() === "") {
    throw new CliError("missing_input", "Can't send an empty prompt.", {
      next: [{ label: "Pass the prompt", argv: ["nyte", "--print", "<PROMPT>"] }],
    });
  }

  return prompt;
}

async function uploadRemoteFiles(
  options: PrintOptions,
  chat: IdChat,
  files: Attachments["files"],
): Promise<readonly { readonly path: string }[]> {
  const { endpoint } = options;

  if (endpoint.kind === "local" || files.length === 0) return [];
  const upload = remoteUploader(endpoint.url);

  try {
    return await mapConcurrent(files, MAX_PARALLEL_UPLOADS, async (file) => {
      const kept = await upload({
        chat,
        file: { ...file, id: crypto.randomUUID() },
        signal: options.signal,
      });

      return { path: kept.path };
    });
  } catch (cause) {
    if (options.signal.aborted) throw new CliError("canceled", "Canceled while uploading files.");
    if (cause instanceof ServerError) {
      throw new CliError(
        cause.code === "bad_request" ? "invalid_arguments" : "failed",
        cause.message,
      );
    }

    throw new CliError(
      "network_error",
      `Couldn't upload local files to ${endpoint.url}: ${formatCause(cause)}`,
    );
  }
}

async function prepareRun(
  server: Server,
  version: Result<"server.version">,
  options: PrintOptions,
  prompt: string,
): Promise<{ readonly chat: IdChat; readonly files: readonly { readonly path: string }[] }> {
  const { flags, endpoint } = options;
  const statRemote = (path: string) => server.call("files.stat", { path });

  const pendingAttachments: Promise<Attachments> =
    endpoint.kind === "local"
      ? Promise.resolve({ files: [], refused: null })
      : attachmentsFor({ text: prompt, localHome: homedir(), statRemote });

  if (flags.target.kind === "chat") {
    const attachments = await pendingAttachments;

    if (attachments.refused !== null) {
      throw new CliError("invalid_arguments", attachments.refused);
    }

    const files = await uploadRemoteFiles(options, flags.target.id, attachments.files);

    return { chat: flags.target.id, files };
  }

  if (flags.target.kind === "latest") {
    const [{ chats }, attachments] = await Promise.all([
      server.call("chats.list", {}),
      pendingAttachments,
    ]);

    if (attachments.refused !== null) {
      throw new CliError("invalid_arguments", attachments.refused);
    }

    const latest = chats.find((row) => row.parent === undefined);

    if (latest === undefined) {
      throw new CliError("not_found", "Can't continue the latest chat. There are no chats yet.", {
        next: [
          { label: "Start one", argv: ["nyte", ...endpointArgs(flags), "--print", "<PROMPT>"] },
        ],
      });
    }

    const files = await uploadRemoteFiles(options, latest.id, attachments.files);

    return { chat: latest.id, files };
  }

  const [folder, attachments] = await Promise.all([
    endpoint.kind === "local"
      ? Promise.resolve(options.cwd)
      : startFolder({
          localCwd: options.cwd,
          localHome: homedir(),
          serverHome: version.home,
          statRemote,
        }),
    pendingAttachments,
  ]);

  if (attachments.refused !== null) {
    throw new CliError("invalid_arguments", attachments.refused);
  }

  const chat: IdChat = `chat_${crypto.randomUUID()}`;
  const [, files] = await Promise.all([
    server
      .call("chats.create", {
        id: chat,
        folder,
        ...(flags.model === undefined ? {} : { model: flags.model }),
        ...(flags.thinking === undefined ? {} : { thinking: flags.thinking }),
      })
      .catch((cause: unknown) => {
        throw refused(cause, chat, options.signal);
      }),
    uploadRemoteFiles(options, chat, attachments.files),
  ]);

  return { chat, files };
}

function secretName(question: ActivityRecord): string {
  const title = question.title ?? "";

  return title === "" ? "a secret" : printable(title);
}

async function readHidden(prompt: string, signal: AbortSignal): Promise<string | null> {
  const input = process.stdin;
  const characters: string[] = [];
  const read = Promise.withResolvers<string | null>();
  const withdrawn = (): void => read.resolve(null);
  const typed = (chunk: string): void => {
    if (chunk.startsWith("\u001B")) return;

    for (const character of chunk) {
      const value = characters.join("");

      if (character === "\u0003") {
        read.resolve(null);
        break;
      }

      if ((character === "\r" || character === "\n") && value.trim() !== "") {
        read.resolve(value);
        break;
      }

      if (character === "\u007F" || character === "\b") characters.pop();
      else if (character === "\u0015") characters.length = 0;
      else if (character >= " ") characters.push(character);
    }
  };

  process.stderr.write(prompt);
  input.setRawMode(true);
  input.setEncoding("utf8");
  input.on("data", typed);
  input.resume();
  signal.addEventListener("abort", withdrawn, { once: true });

  try {
    return await read.promise;
  } finally {
    signal.removeEventListener("abort", withdrawn);
    input.off("data", typed);
    input.setRawMode(false);
    input.pause();
    process.stderr.write("\n");
  }
}

async function askSecret(
  question: ActivityRecord,
  signal: AbortSignal,
): Promise<{ readonly text: string } | null> {
  process.stderr.write(`? The run asks for ${secretName(question)}.\n`);

  if ((question.msg ?? "") !== "") process.stderr.write(`  ${printable(question.msg ?? "")}\n`);
  const value = await readHidden("  Value (hidden): ", signal);

  return value === null ? null : { text: value };
}

async function ask(
  question: ActivityRecord,
  signal: AbortSignal,
): Promise<
  { readonly action: string } | { readonly text: string } | { readonly answers: string[][] } | null
> {
  const prompt = createInterface({ input: process.stdin, output: process.stderr });
  const closed = new Promise<null>((resolve) => {
    prompt.once("close", () => resolve(null));
  });
  const close = (): void => prompt.close();
  const structured = (question.questions ?? []).length > 0;
  const actions = question.actions ?? [];

  signal.addEventListener("abort", close, { once: true });

  try {
    const answers: string[][] = [];

    for (const field of questionFields(question)) {
      process.stderr.write(`? ${printable(field.question)}\n`);

      for (const [index, option] of field.options.entries()) {
        process.stderr.write(`  ${String(index + 1)}. ${printable(option.label)}\n`);
      }

      for (;;) {
        const label =
          field.options.length === 0
            ? "  Answer: "
            : structured
              ? "  Number or answer: "
              : "  Number: ";
        const line = await Promise.race([prompt.question(label).catch(() => null), closed]);

        if (line === null) {
          process.stderr.write("\n");

          return null;
        }
        const reply = line.trim();

        if (reply === "") continue;
        const picked = field.options[Number(reply) - 1];

        if (structured) {
          answers.push([picked === undefined ? reply : picked.label]);
          break;
        }
        if (actions.length === 0) return { text: reply };
        const action = actions[Number(reply) - 1];

        if (action !== undefined) return { action: action.id };
      }
    }

    return { answers };
  } finally {
    signal.removeEventListener("abort", close);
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

  return entryText(read.entry, part) || (step.text ?? "");
}

async function answerText(server: Server, chat: IdChat, answer: ChatsReply): Promise<string> {
  if (answer.clipped === undefined) return answer.text;
  const read = await server.call("entries.read", { chat, entry: answer.id });

  return entryText(read.entry, undefined);
}

function out(document: object | string): void {
  process.stdout.write(typeof document === "string" ? document : `${JSON.stringify(document)}\n`);
}

export async function printRun(options: PrintOptions): Promise<number> {
  const { flags, mode } = options;
  const prompt = await readPrompt(flags, mode);
  const { server, version } = await openReachableServer(
    options.endpoint,
    process.env,
    options.signal,
  );
  const report = (status: ProgramState): void => {
    if (mode.tty.stderr) {
      process.stderr.write(encode({ ...status, title: null, server: version.id }));
    }
  };
  const watching = new AbortController();
  const prompting = new AbortController();
  let stop: (() => void) | null = null;

  try {
    const { chat, files } = await prepareRun(server, version, options, prompt);
    const sent: IdEntry = `entry_${crypto.randomUUID()}`;
    const open: NextStep = {
      label: "Open the chat",
      argv: ["nyte", ...endpointArgs(flags), "--chat", chat],
    };

    let mine: ChatsTurn | null = null;
    let ended: ChatsRunView | null = null;
    let takenBack = false;
    let waiting = false;
    let followed: IdRun | null = null;
    let progress = "";

    let stopAsked = options.signal.aborted;
    const stopOrWithdraw = (): void => {
      if (followed !== null) {
        void server.call("runs.stop", { chat, run: followed }).catch(() => undefined);
      } else if (waiting) {
        void server.call("inbox.remove", { chat, item: sent }).catch(() => undefined);
      }
    };

    stop = (): void => {
      stopAsked = true;
      stopOrWithdraw();
    };

    options.signal.addEventListener("abort", stop, { once: true });

    const prompts = new Map<string, AbortController>();
    let records: readonly ActivityRecord[] = [];
    const blocked: CliError[] = [];
    let answering = Promise.resolve();

    const answer = async (question: ActivityRecord, signal: AbortSignal): Promise<void> => {
      if (signal.aborted || stopAsked) return;
      report({
        state: "blocked",
        kind: blockedKind(question.kind),
        msg: question.msg ?? "Needs an answer",
      });
      const given =
        question.kind === "secret"
          ? await askSecret(question, signal)
          : await ask(question, signal);

      if (given === null) {
        if (signal.aborted) return;
        stopAsked = true;
        process.kill(process.pid, "SIGINT");

        return;
      }

      try {
        await server.call("activity.act", { id: question.id, ...given }, { signal });
      } catch (cause) {
        if (signal.aborted) return;
        prompts.delete(question.id);
        process.stderr.write(`! Couldn't send the answer: ${printable(formatCause(cause))}\n`);
        consider();
      }
    };

    const consider = (): void => {
      if (prompting.signal.aborted) return;
      const questions = records.filter(
        (record) => record.chat === chat && record.run === followed && record.state === "blocked",
      );

      for (const [id, asking] of prompts) {
        if (questions.some((question) => question.id === id)) continue;
        asking.abort();
        prompts.delete(id);
      }

      for (const question of questions) {
        if (prompts.has(question.id)) continue;
        const secret = question.kind === "secret";
        const unmasked =
          secret && mode.interactive && typeof process.stdin.setRawMode !== "function";

        if (!mode.interactive || unmasked) {
          report({
            state: "blocked",
            kind: blockedKind(question.kind),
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
          prompting.abort();
          watching.abort();

          return;
        }

        const asking = new AbortController();
        const signal = AbortSignal.any([asking.signal, prompting.signal]);

        prompts.set(question.id, asking);
        answering = answering
          .then(() => answer(question, signal))
          .finally(() => {
            if (!prompting.signal.aborted) {
              report({ state: "working", msg: progress === "" ? "Working" : progress });
            }
          });
      }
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
        ...(files.length === 0 ? {} : { files: [...files] }),
      })
      .catch((cause: unknown) => {
        throw refused(cause, chat, options.signal);
      });
    report({ state: "working", msg: "Working" });

    try {
      for await (const event of server.watch(
        "turns.watch",
        { chat },
        { signal: watching.signal },
      )) {
        mine = event.turns.find((turn) => turn.id === sent) ?? null;

        if (mine === null) {
          waiting = event.waiting_ids?.includes(sent) ?? (event.waiting ?? 0) > 0;

          if (!waiting || followed !== null) {
            takenBack = true;
            break;
          }
          if (stopAsked) stopOrWithdraw();
          const since = heldSince(event);

          if (since !== undefined && !stopAsked) {
            report({ state: "error", msg: since });

            throw new CliError("run_failed", `The message is queued. ${since}.`, { next: [open] });
          }
          continue;
        }
        const turnRun = mine.run;
        const arrived = followed === null;
        followed = turnRun;
        if (arrived && stopAsked) stopOrWithdraw();
        if (arrived) consider();
        const last = mine.work.last ?? "";

        if (last !== "" && last !== progress) {
          report({ state: "working", msg: last });

          if (!flags.json) process.stderr.write(`  ${printable(last)}\n`);
          progress = last;
        }
        const run = event.runs.find((candidate) => candidate.id === turnRun);

        if (run?.status !== undefined && !runIsActive(run)) {
          ended = run;
          break;
        }
      }
    } catch (cause) {
      if (
        !(cause instanceof ServerError) ||
        (cause.code !== "unavailable" && cause.code !== "canceled")
      ) {
        throw cause;
      }
    }

    prompting.abort();
    await answering;

    const [asked] = blocked;

    if (asked !== undefined) throw asked;

    if (takenBack) {
      report({ state: "idle", msg: "Stopped" });

      throw new CliError(
        options.signal.aborted ? "canceled" : "run_stopped",
        followed === null
          ? "The message was taken back before a run took it."
          : "The run was stopped before it answered, so the message was taken back.",
        { next: [open] },
      );
    }

    if (ended === null || ended.status === undefined || mine === null) {
      report({ state: "error", msg: "Lost the connection to the Nyte server" });

      throw new CliError(
        options.signal.aborted ? "canceled" : "network_error",
        "The Nyte server closed the connection before the run ended.",
        { next: [open] },
      );
    }

    if (flags.json) {
      const steps = await readWork(server, chat, mine.id);
      const texts = await Promise.all(
        steps.map((step) =>
          step.kind === "text" ? stepText(server, chat, step) : Promise.resolve(null),
        ),
      );

      for (let i = 0; i < steps.length; i++) {
        const step = steps[i];

        if (step === undefined) continue;

        if (step.kind === "tool") {
          out({
            type: "tool",
            name: step.name ?? "tool",
            outcome: step.outcome ?? (step.result === undefined ? "unknown" : "ok"),
          });
        }

        if (step.kind === "text") out({ type: "text", text: texts[i] ?? "" });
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
        `\n  Continue this chat:\n    ${paint(mode.stderr, "cyan", shellCommand(open.argv))}\n`,
      );
    }

    return 0;
  } finally {
    if (stop !== null) options.signal.removeEventListener("abort", stop);
    prompting.abort();
    watching.abort();
    server.close();
  }
}
