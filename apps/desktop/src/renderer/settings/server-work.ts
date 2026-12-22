import type { Connection } from "@nyte-ai/sdk/connect";
import type { ShellServerWait } from "../../shared/bridge-contract.ts";

/** What a restart or stop does to a run: it picks up again, waits, fails, or stops. */
export type RunFate = "resumes" | "waits" | "fails" | "stops";

/** A chat's run in progress, as `server.work` reports it. */
export interface WorkRun {
  /** The chat's id. */
  readonly chat: string;
  /** The provider of the run's model, when the server named one. */
  readonly provider: string | undefined;
  /** A message waits behind the run in its chat, and starts once the run has failed. */
  readonly waiting: boolean;
  readonly fate: RunFate;
}

/** A terminal with a command running, as `server.work` reports it. */
export interface WorkTerminal {
  readonly name: string;
  /** Whether its command comes back when the server starts again. */
  readonly resumes: boolean;
}

/** An open file whose text isn't on disk yet, as `server.work` reports it. */
export interface WorkDocument {
  readonly path: string;
}

/** The work `server.work` counts on the server, which a restart or stop pauses or loses. */
export interface ServerWork {
  readonly runs: readonly WorkRun[];
  readonly terminals: readonly WorkTerminal[];
  /** Files with unsaved text. Empty from a server that doesn't report them. */
  readonly documents: readonly WorkDocument[];
}

const FATES: ReadonlySet<string> = new Set<RunFate>(["resumes", "waits", "fails", "stops"]);

function record(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function namesFate(value: unknown): value is RunFate {
  return typeof value === "string" && FATES.has(value);
}

/**
 * Reads the answer to `server.work`, keeping only what the confirmation names. Entries it can't
 * read are dropped. Returns `undefined` when the value isn't an answer at all.
 */
export function parseServerWork(value: unknown): ServerWork | undefined {
  if (!record(value) || !Array.isArray(value["runs"]) || !Array.isArray(value["terminals"])) {
    return undefined;
  }
  const runs = value["runs"].flatMap((run: unknown): WorkRun[] => {
    if (!record(run) || typeof run["chat"] !== "string" || !namesFate(run["fate"])) return [];
    const model = run["model"];
    const provider = record(model) ? model["provider"] : undefined;

    return [
      {
        chat: run["chat"],
        provider: typeof provider === "string" ? provider : undefined,
        waiting: run["waiting"] === true,
        fate: run["fate"],
      },
    ];
  });
  const terminals = value["terminals"].flatMap((terminal: unknown): WorkTerminal[] =>
    record(terminal) && typeof terminal["name"] === "string"
      ? [{ name: terminal["name"], resumes: terminal["resumes"] === true }]
      : [],
  );

  const listed: readonly unknown[] = Array.isArray(value["documents"]) ? value["documents"] : [];
  const documents = listed.flatMap((document): WorkDocument[] =>
    record(document) && typeof document["path"] === "string" ? [{ path: document["path"] }] : [],
  );

  return { runs, terminals, documents };
}

/**
 * Asks the server for its work. Resolves to `undefined` when the call fails or the answer can't be
 * read, as with a server that has no `server.work`. It never rejects.
 */
export async function readServerWork(connection: Connection): Promise<ServerWork | undefined> {
  try {
    const answer: unknown = await connection.call("server.work", {});

    return parseServerWork(answer);
  } catch {
    return undefined;
  }
}

/**
 * Whether a restart or stop loses anything: a run that fails, a terminal command that doesn't come
 * back, or a file's unsaved text.
 */
export function losesWork(work: ServerWork): boolean {
  return (
    work.runs.some((run) => run.fate === "fails") ||
    work.terminals.some((terminal) => !terminal.resumes) ||
    work.documents.length > 0
  );
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function series(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");

  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

function countChats(runs: readonly WorkRun[]): number {
  return new Set(runs.map((run) => run.chat)).size;
}

const GENERIC =
  "Chats that can pause pick up where they left off. The others stop, and so do commands running in terminals.";

function fileNames(documents: readonly WorkDocument[]): readonly string[] {
  const named = documents.map(({ path }) => ({ path, name: path.split(/[\\/]/u).at(-1) ?? path }));

  return named.map(({ path, name }) =>
    named.some((other) => other.name === name && other.path !== path) ? path : name,
  );
}

function lostText(files: readonly string[]): string | undefined {
  return files.length === 0
    ? undefined
    : `Your unsaved changes in ${series([...new Set(files)])} will be lost.`;
}

function stopped(work: ServerWork, providerName: (provider: string) => string): string | undefined {
  const failing = work.runs.filter((run) => run.fate === "fails");
  const providers = [...new Set(failing.map((run) => run.provider ?? ""))];
  const chats = providers.map((provider) => {
    const count = countChats(failing.filter((run) => (run.provider ?? "") === provider));
    const name = provider === "" ? "" : `${providerName(provider)} `;

    return plural(count, `${name}chat`, `${name}chats`);
  });
  const ended = work.terminals.filter((terminal) => !terminal.resumes).map((each) => each.name);
  const terminals =
    ended.length === 0
      ? []
      : ended.length <= 2 && !ended.includes("")
        ? [`the ${series(ended)} ${ended.length === 1 ? "terminal" : "terminals"}`]
        : [plural(ended.length, "terminal", "terminals")];
  const waiting = countChats(failing.filter((run) => run.waiting));
  const starts =
    waiting === 0
      ? ""
      : waiting === 1
        ? ", and 1 chat's waiting message will start"
        : `, and ${String(waiting)} chats' waiting messages will start`;

  return chats.length + terminals.length === 0
    ? undefined
    : `This stops ${series([...chats, ...terminals])}${starts}.`;
}

function goingOn(work: ServerWork): number {
  return countChats(work.runs.filter((run) => run.fate === "resumes" || run.fate === "waits"));
}

const OTHERS = "Other chats pick up where they left off.";

function sentences(parts: readonly (string | undefined)[]): string {
  return parts.filter((part) => part !== undefined).join(" ");
}

/**
 * Writes what the restart or stop confirmation says: the files whose unsaved text is lost, the
 * chats that stop, counted by provider, the terminals whose commands end, the waiting messages that
 * then start, and that the other chats go on. When `work` is `undefined` it says what happens in
 * general. `providerName` turns a provider id into the name shown.
 */
export function workSentence(
  work: ServerWork | undefined,
  providerName: (provider: string) => string,
): string {
  if (work === undefined) return GENERIC;

  return sentences([
    lostText(fileNames(work.documents)),
    stopped(work, providerName),
    goingOn(work) > 0 ? OTHERS : undefined,
  ]);
}

/**
 * Writes what Finish Now asks: what {@link workSentence} says, with what only the main process
 * knows from `on`. That is unsaved text in a window's Editor, and chats a restart interrupts though
 * the server could pause them.
 */
export function finishSentence(
  work: ServerWork | undefined,
  on: readonly ShellServerWait[],
  providerName: (provider: string) => string,
): string {
  const lost = lostText([
    ...fileNames(work?.documents ?? []),
    ...on.flatMap((wait) =>
      wait.kind !== "file" || work?.documents.some(({ path }) => path.endsWith(`/${wait.name}`))
        ? []
        : [wait.name === "" ? "the Editor" : wait.name],
    ),
  ]);

  if (work === undefined) return sentences([lost, GENERIC]);
  const stops = stopped(work, providerName);
  const interrupted = on.reduce(
    (sum, wait) => (wait.kind === "chats" && wait.provider === undefined ? sum + wait.count : sum),
    0,
  );
  const interrupts =
    interrupted === 0
      ? undefined
      : `${stops === undefined ? "This" : "It also"} interrupts ${plural(interrupted, "working chat", "working chats")}.`;

  return (
    sentences([lost, stops, interrupts, goingOn(work) > interrupted ? OTHERS : undefined]) ||
    GENERIC
  );
}
