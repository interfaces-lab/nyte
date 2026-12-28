import { Loader } from "@nyte-ai/ui/loader";
import { glyph } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { deferredComponent } from "../lib/deferred-component.ts";
import { TaskMark } from "../shared/task-mark.tsx";
import type { WorkbenchTabId } from "../workbench/model.ts";
import { defineTabView } from "../workbench/tab-views.ts";
import { closeTerminal } from "./terminal-close.ts";
import { TerminalCloseDialog } from "./terminal-close-dialog.tsx";
import { terminalHost } from "./terminal-host.ts";
import "./terminal-kind.ts";
import type { ProgramRecord } from "./terminal-program-status.ts";
import {
  getTerminal,
  subscribeTerminals,
  terminalActions,
  terminalLabel,
  useTerminalRuntime,
} from "./terminal-store.ts";
import { terminalChord, toggleTerminal } from "./toggle-terminal.ts";
import { holdTerminalHost, launchTerminal, restoreTerminalTabs } from "./terminal-tabs.ts";

const TerminalPanel = deferredComponent(
  async () => (await import("./terminal-panel.tsx")).TerminalPanel,
);

const PROGRAM_URGENCY = ["blocked", "error", "working", "done"] as const;

const PROGRAM_LABELS = {
  working: "Working",
  done: "Done",
  blocked: "Needs attention",
  error: "Failed",
  permission: "Needs approval",
  question: "Needs an answer",
  auth: "Sign in required",
} as const;

const PROGRAM_MARKS = {
  working: <TaskMark state="working" job />,
  blocked: <TaskMark state="waiting" />,
  done: <TaskMark state="done" unread />,
  error: <TaskMark state="failed" />,
} satisfies Record<ProgramRecord["state"], ReactElement>;

const styles = create({
  running: { display: "inline-flex", width: glyph.md, height: glyph.md, flexShrink: 0 },
});

function urgentProgram(records: readonly ProgramRecord[] = []): ProgramRecord | undefined {
  return PROGRAM_URGENCY.map((state) => records.findLast((record) => record.state === state)).find(
    (record) => record !== undefined,
  );
}

function describeProgram(program: ProgramRecord): string {
  const label = PROGRAM_LABELS[program.kind ?? program.state];
  const progress = program.progress === undefined ? "" : ` ${String(program.progress)}%`;

  return [program.title ?? program.id, label + progress, program.msg]
    .filter((part) => part !== undefined && part !== "")
    .join(" · ");
}

function TerminalMark({ id }: { readonly id: WorkbenchTabId }): ReactElement | null {
  const terminal = useTerminalRuntime().get(id);
  const program = urgentProgram(terminal?.program);

  if (program !== undefined) return PROGRAM_MARKS[program.state];
  if (terminal?.kind !== "job" || terminal.state.kind !== "running") return null;

  return (
    <span aria-label="Running" {...props(styles.running)}>
      <Loader />
    </span>
  );
}

defineTabView({
  kind: "terminal",
  subscribe: subscribeTerminals,
  name(tab) {
    const terminal = getTerminal(tab.id);

    return terminal === undefined ? undefined : terminalLabel(terminal);
  },
  facts(tab, label) {
    const agent = tab.owner === "job";
    const terminal = getTerminal(tab.id);

    if (terminal === undefined) return { agent };
    const program = urgentProgram(terminal.program);

    return {
      agent,
      title: [
        agent ? `${label} · Agent command · read-only` : terminal.cwd,
        program === undefined ? undefined : describeProgram(program),
      ]
        .filter((part) => part !== undefined && part !== "")
        .join("\n"),
      rename: (title) => void terminalActions.rename(tab.id, title),
      refresh: () => terminalActions.refresh(tab.id),
    };
  },
  launch: { repeats: true, open: (view) => void launchTerminal(view) },
  close: (view, tab) => closeTerminal(view, tab.id),
  hold(view, connection) {
    restoreTerminalTabs(view);

    return holdTerminalHost(view, terminalHost(connection));
  },
  onKey(view, event) {
    const chord = terminalChord(event);

    if (chord === undefined) return false;
    if (chord === "new") launchTerminal(view);
    else toggleTerminal(view);

    return true;
  },
  Mark: ({ tab }) => <TerminalMark id={tab.id} />,
  Dialog: TerminalCloseDialog,
  Panel: ({ tab, viewKey, visible, connection }) => (
    <TerminalPanel
      tabId={tab.id}
      terminal={tab.terminal}
      owner={tab.owner}
      folder={viewKey}
      host={terminalHost(connection)}
      visible={visible}
    />
  ),
});
