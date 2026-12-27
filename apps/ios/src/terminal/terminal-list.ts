import type {
  IdChat,
  IdTerminal,
  IdWorkspace,
  TerminalsTerminal,
  WorkspacesWorkspace,
} from "@nyte-ai/sdk/server";
import { exitNote, findWorkspace, replyAge } from "@nyte-ai/sdk/view";
import type { TerminalStatus } from "../../modules/nyte-terminal/src/terminal-connection.ts";
import type { RunState } from "../ui/run-state.ts";

export type TerminalScope =
  | { readonly kind: "folder"; readonly workspace: IdWorkspace }
  | { readonly kind: "chat"; readonly chat: IdChat };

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

export function startedByAgent(terminal: Pick<TerminalsTerminal, "command">): boolean {
  return (terminal.command ?? "").trim() !== "";
}

export function terminalTitle(
  terminal: Pick<TerminalsTerminal, "command" | "title" | "resume">,
  programTitle = "",
): string {
  const program = terminalProgram(terminal);
  const agent = program.kind === "agent" ? AGENT_NAMES[program.agent] : "";

  return (
    [terminal.title, terminal.command, programTitle.replace(/^[^\p{L}\p{N}~/.$]+/u, ""), agent]
      .map((name) => name?.trim() ?? "")
      .find((name) => name !== "") ?? "Shell"
  );
}

const AGENT_NAMES = { claude: "Claude Code", codex: "Codex" } as const;

export function terminalProgram(terminal: Pick<TerminalsTerminal, "command" | "resume">) {
  const command = (terminal.command ?? "").trim().replace(/^cd\s+\S+\s*&&\s*/u, "");
  const first = terminal.resume?.[0] ?? command.split(/\s/u)[0] ?? "";
  const name = first.split("/").at(-1) ?? "";

  if (name === "claude" || name === "codex") return { kind: "agent", agent: name } as const;
  const letter = /[\p{L}\p{N}]/u.exec(name)?.[0];

  return letter === undefined
    ? ({ kind: "shell" } as const)
    : ({ kind: "command", letter: letter.toUpperCase() } as const);
}

export function findScope(
  terminal: Pick<TerminalsTerminal, "chat" | "folder">,
  workspaces: readonly Pick<WorkspacesWorkspace, "id" | "path">[],
): TerminalScope | undefined {
  if (terminal.chat !== undefined) return { kind: "chat", chat: terminal.chat };
  const workspace = findWorkspace(terminal.folder, workspaces)?.id;

  return workspace === undefined ? undefined : { kind: "folder", workspace };
}

export function scopeKey(scope: TerminalScope): string {
  return scope.kind === "chat" ? scope.chat : scope.workspace;
}

export function pageOrder(
  known: readonly IdTerminal[],
  listed: readonly Pick<TerminalsTerminal, "id" | "started_at">[],
  starting: readonly IdTerminal[],
): readonly IdTerminal[] {
  const ids = listed.toSorted((a, b) => a.started_at - b.started_at).map((terminal) => terminal.id);
  const present = new Set([...ids, ...starting]);
  const kept = known.filter((id) => present.has(id));
  const next = [...new Set([...kept, ...ids, ...starting])];

  return next.length === known.length && next.every((id, index) => id === known[index])
    ? known
    : next;
}

export function pageAfter(
  shown: IdTerminal,
  known: readonly IdTerminal[],
  next: readonly IdTerminal[],
): IdTerminal | undefined {
  if (next.includes(shown)) return shown;
  const after = known.slice(known.indexOf(shown) + 1).find((id) => next.includes(id));

  return after ?? next.at(-1);
}

export function terminalState(terminal: Pick<TerminalsTerminal, "command" | "busy" | "exit">): {
  readonly status: RunState;
  readonly label: string;
} {
  if (terminal.exit !== undefined) {
    const code = terminal.exit.code;
    const failed = code !== undefined && code > 0;

    return {
      status: failed ? "failed" : "neutral",
      label: (exitNote(terminal.exit) ?? "Exited.").replace(/\.$/u, ""),
    };
  }

  if (startedByAgent(terminal) || terminal.busy) {
    return { status: "working", label: "Running" };
  }

  return { status: "neutral", label: "Idle" };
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

export type PrimaryAction = "type" | "take" | "wait" | "rerun" | "stop" | "none";

export function primaryAction(
  terminal: Pick<TerminalsTerminal, "command" | "exit"> | undefined,
  status: TerminalStatus,
): PrimaryAction {
  const job = terminal !== undefined && startedByAgent(terminal);

  if (terminal?.exit !== undefined || status.phase === "exited") return job ? "none" : "rerun";

  if (job) return "stop";

  if (status.phase !== "live") return "wait";

  return status.size.yours ? "type" : "take";
}

export function terminalNote(
  terminal: TerminalsTerminal | undefined,
  status: TerminalStatus,
  now: number,
): string {
  if (status.phase === "connecting") return "Connecting…";

  if (status.phase === "reconnecting") return "Reconnecting…";

  if (status.phase === "exited") {
    const age = status.exitedAt === null ? "" : ` · ${replyAge(status.exitedAt, now)}`;

    return `${terminal?.exit === undefined ? "Exited" : terminalState(terminal).label}${age}`;
  }
  const label = terminal === undefined ? "Idle" : terminalState(terminal).label;

  if (terminal !== undefined && startedByAgent(terminal)) return `Agent job · ${label}`;
  const { yours, owner, columns, rows } = status.size;

  return yours ? label : `Sized for ${owner} · ${String(columns)} × ${String(rows)}`;
}
