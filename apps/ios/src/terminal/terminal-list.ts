import type {
  IdChat,
  IdTerminal,
  IdWorkspace,
  TerminalsTerminal,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { exitNote, findWorkspace } from "@nyte-ai/sdk/view";
import type { RunState } from "../ui/run-state.ts";

/** Whose terminals a list shows: a folder's, or a chat's. */
export type TerminalScope =
  | { readonly kind: "folder"; readonly workspace: IdWorkspace }
  | { readonly kind: "chat"; readonly chat: IdChat };

/** A terminals route's scope: its folder, else its chat; undefined when it names neither. */
export function parseTerminalScope({
  workspace,
  chat,
}: {
  readonly workspace: IdWorkspace | undefined;
  readonly chat: string | undefined;
}): TerminalScope | undefined {
  if (workspace !== undefined) return { kind: "folder", workspace };

  return chat?.startsWith("chat_") === true ? { kind: "chat", chat } : undefined;
}

/** The route that lists a scope's terminals; a chat's starts new shells in `folder`. */
export function terminalsHref(
  scope: TerminalScope,
  folder?: string,
): { pathname: "/terminals"; params: Record<string, string> } {
  return {
    pathname: "/terminals",
    params:
      scope.kind === "folder"
        ? { workspace: scope.workspace }
        : { chat: scope.chat, ...(folder === undefined ? {} : { folder }) },
  };
}

/** How a terminal stands, in a word for its row and the mark beside it. */
export interface TerminalState {
  readonly status: RunState;
  readonly label: string;
  readonly running: boolean;
}

/** The grid a terminal starts at before a phone's view has measured its own. */
export const START_SIZE = { columns: 80, rows: 24 } as const;

/**
 * Whether the terminal is a job an agent's shell started: it runs the command it was given, and
 * the phone only watches it and can stop it. A shell someone opened runs no command.
 */
export function startedByAgent(terminal: Pick<TerminalsTerminal, "command">): boolean {
  return (terminal.command ?? "").trim() !== "";
}

/** The terminal's name in a list and its screen's title: its command, or "Shell". */
export function terminalTitle(terminal: Pick<TerminalsTerminal, "command">): string {
  return (terminal.command ?? "").trim() || "Shell";
}

/** Where the terminal stands: running, busy with a program, or how it exited. */
export function terminalState(
  terminal: Pick<TerminalsTerminal, "command" | "busy" | "exit">,
): TerminalState {
  if (terminal.exit !== undefined) {
    const code = terminal.exit.code;
    const failed = code !== undefined && code > 0;

    return {
      status: failed ? "failed" : "neutral",
      label: (exitNote(terminal.exit) ?? "Exited.").replace(/\.$/u, ""),
      running: false,
    };
  }

  if (startedByAgent(terminal) || terminal.busy) {
    return { status: "working", label: "Running", running: true };
  }

  return { status: "neutral", label: "Idle", running: true };
}

/**
 * The scope's terminals, running ones first and then the newest. A folder holds the terminals
 * whose folder lies in it and in no folder nested inside it, as its chats are grouped.
 */
export function terminalsIn(
  terminals: readonly TerminalsTerminal[],
  scope: TerminalScope,
  workspaces: readonly Pick<WorkspacesWorkspace, "id" | "path">[],
): readonly TerminalsTerminal[] {
  const kept = terminals.filter((terminal) =>
    scope.kind === "chat"
      ? terminal.chat === scope.chat
      : findWorkspace(terminal.folder, workspaces)?.id === scope.workspace,
  );

  return kept.toSorted(
    (a, b) =>
      Number(a.exit !== undefined) - Number(b.exit !== undefined) || b.started_at - a.started_at,
  );
}

/** A folder's terminals in a few words, as "2 running · 1 exited"; undefined when it has none. */
export function terminalsSummary(terminals: readonly TerminalsTerminal[]): string | undefined {
  const exited = terminals.filter((terminal) => terminal.exit !== undefined).length;
  const running = terminals.length - exited;
  const parts = [
    running === 0 ? undefined : `${String(running)} running`,
    exited === 0 ? undefined : `${String(exited)} exited`,
  ].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(" \u00B7 ");
}

/** A new terminal's ID, which the phone picks so it can open the terminal it starts. */
export function newTerminalId(): IdTerminal {
  return `term_${crypto.randomUUID()}`;
}
