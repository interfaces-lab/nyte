import type { AppWork, AppWorkRun } from "@nyte-ai/sdk/server";

export function losesWork({ runs, terminals, subagents = [], debugging = [] }: AppWork): boolean {
  return (
    runs.some((run) => run.fate === "fails") ||
    terminals.some((terminal) => !terminal.resumes) ||
    subagents.length > 0 ||
    debugging.length > 0
  );
}

function plural(count: number, one: string, many: string): string {
  return `${String(count)} ${count === 1 ? one : many}`;
}

function series(parts: readonly string[]): string {
  if (parts.length <= 1) return parts.join("");

  return `${parts.slice(0, -1).join(", ")} and ${parts.at(-1) ?? ""}`;
}

function countChats(runs: readonly AppWorkRun[]): number {
  return new Set(runs.map((run) => run.chat)).size;
}

const GENERIC =
  "Chats pick up where they left off once it starts again. Commands running in terminals stop. Unsaved changes in files that aren't open in a window may be lost.";

function stopped(work: AppWork, providerName: (provider: string) => string): string | undefined {
  const failing = work.runs.filter((run) => run.fate === "fails");
  const providers = [...new Set(failing.map((run) => run.model?.provider ?? ""))];
  const chats = providers.map((provider) => {
    const count = countChats(failing.filter((run) => (run.model?.provider ?? "") === provider));
    const name = provider === "" ? "" : `${providerName(provider)} `;

    return plural(count, `${name}chat`, `${name}chats`);
  });
  const ended = work.terminals.filter((terminal) => !terminal.resumes).map((each) => each.name);
  const debugged = work.debugging?.length ?? 0;
  const programs =
    debugged === 0
      ? []
      : [plural(debugged, "program under the debugger", "programs under the debugger")];
  const terminals =
    ended.length === 0
      ? []
      : ended.length <= 2 && !ended.includes("")
        ? [`the ${series(ended)} ${ended.length === 1 ? "terminal" : "terminals"}`]
        : [plural(ended.length, "terminal", "terminals")];
  const count = work.subagents?.length ?? 0;
  const subagents = count === 0 ? [] : [plural(count, "subagent", "subagents")];
  const waiting = countChats(failing.filter((run) => run.waiting));
  const starts =
    waiting === 0
      ? ""
      : waiting === 1
        ? ", and 1 chat's waiting message will start"
        : `, and ${String(waiting)} chats' waiting messages will start`;

  const ending = [...chats, ...subagents, ...terminals, ...programs];

  return ending.length === 0 ? undefined : `This stops ${series(ending)}${starts}.`;
}

export function workSentence(
  work: AppWork | undefined,
  providerName: (provider: string) => string,
): string {
  if (work === undefined) return GENERIC;
  if (!losesWork(work)) return "Chats pick up where they left off once it starts again.";

  return [
    stopped(work, providerName),
    work.runs.some((run) => run.fate === "resumes" || run.fate === "waits")
      ? "Other chats pick up where they left off."
      : undefined,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(" ");
}

/** What a quit interrupts, what it ends for good, and that agents go on after it. Empty when nothing is at work. */
export function quitSentence(work: AppWork, providerName: (provider: string) => string): string {
  const working = countChats(work.runs.filter((run) => run.fate !== "stops"));

  return [
    working === 0 ? undefined : `${plural(working, "chat is", "chats are")} working.`,
    stopped(work, providerName),
    work.runs.some((run) => run.fate === "resumes" || run.fate === "waits")
      ? "Agents go on when you open Nyte again."
      : undefined,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(" ");
}
