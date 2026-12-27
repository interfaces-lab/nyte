import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceRepository } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { useCursor } from "./cursors.ts";
import { absolutePath } from "../workbench/paths.ts";
import { plural } from "./format.ts";
import { GitBranchMenu } from "./git-branch-menu.tsx";
import { LanguageMode } from "./language-mode.tsx";
import { LanguageTools } from "./language-tools.tsx";
import { takesQuestions, underDebugger } from "./debug-program.ts";
import { placeLabel, programLabel, programLabelNow, sessionLabel } from "./debug-text.ts";
import { useDebugger } from "./debugger.ts";
import type { ProblemCounts } from "./run-problems.ts";
import { askedLabel, needsLook, runSummary, useTestRuns } from "./test-runs.ts";

export interface CursorLocation {
  readonly line: number;
  readonly column: number;
}

interface StatusBarProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly repository: WorkspaceRepository | null;
  /** The file whose language tools are shown: the open one, or for one outside the folder the file that led there. */
  readonly activePath: string | null;
  /** The open file, whose language is shown and chosen. */
  readonly filePath: string | null;
  readonly languageOpen: boolean;
  readonly onLanguageOpenChange: (open: boolean) => void;
  /** What takes the keyboard focus when the language picker closes, as `finalFocus`. */
  readonly languageReturnFocus: () => HTMLElement | boolean;
  readonly cursorSlot?: string | undefined;
  readonly problems: ProblemCounts;
  readonly problemsOpen?: boolean;
  readonly terminalOpen?: boolean;
  readonly testsOpen?: boolean;
  /** Undefined against a server that can't list tests. */
  readonly onToggleTests?: (() => void) | undefined;
  readonly debugOpen?: boolean;
  /** Undefined against a server that has no debugger for the editor. */
  readonly onToggleDebug?: (() => void) | undefined;
  readonly reviewFiles?: number;
  readonly onReview?: () => void;
  readonly onToggleProblems: () => void;
  readonly onToggleTerminal: () => void;
  readonly onGoToLine: () => void;
  readonly onOpenFile: (path: string) => void;
  readonly onBranchChanged?: () => void;
}

function TestsToggle({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  const { run } = useTestRuns().state;
  const failed = (run?.result?.failures.length ?? 0) > 0;
  const look = run !== undefined && needsLook(run);

  return (
    <Toggle
      size="xs"
      icon="test-tube"
      pressed={open}
      title={run === undefined ? "Tests" : `${askedLabel(run.asked)}: ${runSummary(run)}`}
      onPressedChange={onToggle}
    >
      Tests
      {run !== undefined && (
        <span
          role="status"
          {...props(
            look && (failed ? intent.danger : intent.warning),
            styles.tests,
            look && styles.testsTinted,
          )}
        >
          {run.phase === "running" ? "running" : runSummary(run)}
        </span>
      )}
    </Toggle>
  );
}

function DebugToggle({
  open,
  onToggle,
}: {
  readonly open: boolean;
  readonly onToggle: () => void;
}): ReactElement {
  const { shown, now: state, launching, sessions, titles } = useDebugger().state;
  const live = state !== undefined && underDebugger(state);
  const others = sessions.filter(
    (session) => session.id !== shown?.program.id && session.status === "stopped",
  );
  const stopped = live && takesQuestions(state);
  const now = live
    ? stopped
      ? `stopped at ${placeLabel(state.stop?.path, state.stop?.line)}`
      : state.session.status === "starting"
        ? "starting"
        : "running"
    : launching?.phase === "starting"
      ? "starting"
      : undefined;
  const more =
    others.length === 0
      ? undefined
      : `${now === undefined ? "" : "+"}${plural(others.length, "program")} stopped`;
  const title = [
    ...(live
      ? [
          `${programLabel(state.session, shown?.target, titles)}: ${programLabelNow(state, false)}`,
          ...(shown?.own === true ? ["It ends when this window closes"] : []),
        ]
      : []),
    ...others.map(
      (session) => `${programLabel(session, undefined, titles)}: ${sessionLabel(session)}`,
    ),
  ].join("\n");

  return (
    <Toggle
      size="xs"
      icon="bug"
      pressed={open}
      title={title === "" ? "Debug" : title}
      onPressedChange={onToggle}
    >
      Debug
      {(now !== undefined || more !== undefined) && (
        <span
          role="status"
          {...props(
            (stopped || more !== undefined) && intent.warning,
            styles.tests,
            (stopped || more !== undefined) && styles.testsTinted,
          )}
        >
          {[now, more].filter((part) => part !== undefined).join(", ")}
        </span>
      )}
    </Toggle>
  );
}

export function StatusBar({
  connection,
  folder,
  repository,
  activePath,
  filePath,
  languageOpen,
  onLanguageOpenChange,
  languageReturnFocus,
  cursorSlot,
  problems: { errors, warnings, during },
  problemsOpen = false,
  terminalOpen = false,
  testsOpen = false,
  onToggleTests,
  debugOpen = false,
  onToggleDebug,
  reviewFiles = 0,
  onReview,
  onToggleProblems,
  onToggleTerminal,
  onGoToLine,
  onOpenFile,
  onBranchChanged,
}: StatusBarProps): ReactElement {
  const cursor = useCursor(cursorSlot);

  return (
    <footer aria-label="Status bar" {...props(text.xs, styles.bar)}>
      <div {...props(styles.group)}>
        {repository !== null && (
          <GitBranchMenu
            connection={connection}
            folder={folder}
            repository={repository}
            side="top"
            onBranchChanged={onBranchChanged}
          />
        )}
        <Toggle
          size="xs"
          pressed={problemsOpen}
          title={`Problems: ${plural(errors, "error")}, ${plural(warnings, "warning")}${during > 0 ? `, and ${String(during)} during a run` : ""}`}
          onPressedChange={onToggleProblems}
        >
          <span {...props(srOnly)}>
            Problems: {plural(errors, "error")}, {plural(warnings, "warning")}
            {during > 0 && `, and ${String(during)} during a run`}
          </span>
          <span aria-hidden="true" {...props(styles.problems)}>
            <span
              {...props(
                errors > 0 && intent.danger,
                styles.problemMetric,
                errors > 0 && styles.problemAccent,
              )}
            >
              <Icon name="circle-x" size="xs" />
              <span>{errors}</span>
            </span>
            <span
              {...props(
                warnings > 0 && intent.warning,
                styles.problemMetric,
                warnings > 0 && styles.problemAccent,
              )}
            >
              <Icon name="triangle-alert" size="xs" />
              <span>{warnings}</span>
            </span>
            {during > 0 && <span>{during} during a run</span>}
          </span>
        </Toggle>
        {onToggleTests !== undefined && <TestsToggle open={testsOpen} onToggle={onToggleTests} />}
        {onToggleDebug !== undefined && <DebugToggle open={debugOpen} onToggle={onToggleDebug} />}
        <Toggle size="xs" icon="console" pressed={terminalOpen} onPressedChange={onToggleTerminal}>
          Terminal
        </Toggle>
        {reviewFiles > 0 && onReview !== undefined && (
          <Button
            size="xs"
            variant="ghost"
            tone="primary"
            title="Next Edit to Review"
            onClick={onReview}
          >
            <span {...props(styles.tabular)}>
              {reviewFiles} {reviewFiles === 1 ? "File" : "Files"} to Review
            </span>
          </Button>
        )}
      </div>

      <div {...props(styles.group, styles.trailing)}>
        {cursor !== undefined && (
          <Button size="xs" variant="ghost" title="Go to Line" onClick={onGoToLine}>
            <span {...props(styles.tabular)}>
              Ln {cursor.line}, Col {cursor.column}
            </span>
          </Button>
        )}
        {activePath !== null && (
          <LanguageTools
            key={`${folder}\0${activePath}`}
            connection={connection}
            folder={folder}
            path={activePath}
            onOpenFile={onOpenFile}
          />
        )}
        {filePath !== null && (
          <LanguageMode
            key={filePath}
            path={absolutePath(filePath, folder)}
            open={languageOpen}
            onOpenChange={onLanguageOpenChange}
            returnFocus={languageReturnFocus}
          />
        )}
      </div>
    </footer>
  );
}

const styles = create({
  bar: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    flexShrink: 0,
    height: control.heightSm,
    paddingInline: space.s2_5,
    color: role.contentTertiary,
    userSelect: "none",
  },
  group: {
    display: "flex",
    alignItems: "center",
    gap: space.s0_5,
    minWidth: 0,
  },
  trailing: {
    flexShrink: 0,
  },
  problems: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    fontVariantNumeric: "tabular-nums",
  },
  problemMetric: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s0_5,
  },
  tests: {
    marginInlineStart: space.s1,
    fontVariantNumeric: "tabular-nums",
  },
  testsTinted: { color: role.contentAccent },
  problemAccent: {
    color: role.strokeAccent,
  },
  tabular: {
    fontVariantNumeric: "tabular-nums",
  },
});
