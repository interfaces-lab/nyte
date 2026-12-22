import type {
  IdChat,
  IdTerminal,
  IdWorkspace,
  TerminalsTerminal,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { exitNote, findWorkspace } from "@nyte-ai/sdk/view";
import type { RunState } from "../ui/run-state.ts";

export type TerminalScope =
  | { readonly kind: "folder"; readonly workspace: IdWorkspace }
  | { readonly kind: "chat"; readonly chat: IdChat };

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

export interface TerminalState {
  readonly status: RunState;
  readonly label: string;
  readonly running: boolean;
}

export const START_SIZE = { columns: 80, rows: 24 } as const;

export function startedByAgent(terminal: Pick<TerminalsTerminal, "command">): boolean {
  return (terminal.command ?? "").trim() !== "";
}

export function terminalTitle(terminal: Pick<TerminalsTerminal, "command">): string {
  return (terminal.command ?? "").trim() || "Shell";
}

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

export function terminalsSummary(terminals: readonly TerminalsTerminal[]): string | undefined {
  const exited = terminals.filter((terminal) => terminal.exit !== undefined).length;
  const running = terminals.length - exited;
  const parts = [
    running === 0 ? undefined : `${String(running)} running`,
    exited === 0 ? undefined : `${String(exited)} exited`,
  ].filter((part) => part !== undefined);

  return parts.length === 0 ? undefined : parts.join(" \u00B7 ");
}

export function newTerminalId(): IdTerminal {
  return `term_${crypto.randomUUID()}`;
}
