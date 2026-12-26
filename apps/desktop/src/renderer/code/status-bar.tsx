import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageStatus, WorkspaceRepository } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { useCursor } from "./cursors.ts";
import { baseName, LANGUAGE_STATE_LABELS, plural } from "./format.ts";
import { GitBranchMenu } from "./git-branch-menu.tsx";
import { activeWork, nextStatusPoll, workDetail, workLabel } from "./language-status.ts";
import type { StatusPolling } from "./language-status.ts";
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
  readonly activePath: string | null;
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
  readonly onOpenLanguageSettings: () => void;
  readonly onBranchChanged?: () => void;
}

const FAILED_MS = 5000;

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  ts: "TypeScript",
  mts: "TypeScript",
  cts: "TypeScript",
  tsx: "TypeScript React",
  js: "JavaScript",
  mjs: "JavaScript",
  cjs: "JavaScript",
  jsx: "JavaScript React",
  go: "Go",
  rs: "Rust",
  py: "Python",
  json: "JSON",
  jsonc: "JSON with Comments",
  md: "Markdown",
  mdx: "MDX",
  html: "HTML",
  htm: "HTML",
  css: "CSS",
  scss: "SCSS",
  yaml: "YAML",
  yml: "YAML",
  toml: "TOML",
  sh: "Shell",
  bash: "Shell",
  zsh: "Shell",
  sql: "SQL",
  graphql: "GraphQL",
  gql: "GraphQL",
  c: "C",
  h: "C",
  cc: "C++",
  cpp: "C++",
  cxx: "C++",
  hpp: "C++",
  java: "Java",
  kt: "Kotlin",
  kts: "Kotlin",
  swift: "Swift",
  rb: "Ruby",
  php: "PHP",
  xml: "XML",
  svg: "SVG",
  zig: "Zig",
  lua: "Lua",
  proto: "Protocol Buffers",
  mod: "Go Module",
  sum: "Go Sum",
};

const LANGUAGE_BY_BASENAME: Readonly<Record<string, string>> = {
  dockerfile: "Dockerfile",
  makefile: "Makefile",
  gnumakefile: "Makefile",
  "cmakelists.txt": "CMake",
  "go.mod": "Go Module",
  "go.work": "Go Workspace",
};

function languageLabelForPath(path: string): string {
  const base = baseName(path).toLowerCase();
  const named = LANGUAGE_BY_BASENAME[base];

  if (named !== undefined) return named;

  const dot = base.lastIndexOf(".");

  if (dot <= 0 || dot === base.length - 1) return "Plain Text";

  return LANGUAGE_BY_EXTENSION[base.slice(dot + 1)] ?? "Plain Text";
}

function LanguageIndicator({
  connection,
  folder,
  path,
  onClick,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly onClick: () => void;
}): ReactElement {
  const [servers, setServers] = useState<readonly LanguageStatus[]>([]);

  useMountEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let polling: StatusPolling = { polls: 0, quiet: 0 };

    const query = (): void => {
      void connection.call("language.status", { folder, path }, { signal: controller.signal }).then(
        (answer) => {
          if (controller.signal.aborted) return;
          setServers(answer.servers);
          const next = nextStatusPoll(answer.servers, polling);

          if (next !== undefined) {
            polling = next.polling;
            timer = window.setTimeout(query, next.delay);
          }
        },
        () => {
          if (!controller.signal.aborted) timer = window.setTimeout(query, FAILED_MS);
        },
      );
    };

    query();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  });

  const language = languageLabelForPath(path);
  const failed = servers.find((server) => server.state === "failed");
  const starting = servers.find((server) => server.state === "starting");
  const missing = servers.find(
    (server) => server.state === "missing" || server.state === "untrusted",
  );
  const work = activeWork(servers);

  const tooltip =
    servers.length === 0
      ? `${language}\nOpen Editor Settings`
      : `${servers
          .map((server) => {
            const base = `${server.name}: ${LANGUAGE_STATE_LABELS[server.state]}`;
            const said = [base, server.message, server.declared]
              .filter((part) => part !== undefined && part !== "")
              .join(". ");

            return server.progress === undefined || server.progress.done === true
              ? said
              : `${said}, ${workDetail(server.progress)}`;
          })
          .join("\n")}\nOpen Editor Settings`;

  return (
    <div {...props(styles.languageGroup)}>
      {failed !== undefined && (
        <Button
          size="xs"
          variant="ghost"
          tone="danger"
          icon="triangle-alert"
          title={tooltip}
          onClick={onClick}
        >
          <bdi {...props(styles.serverText, truncate)}>{failed.name} failed</bdi>
        </Button>
      )}
      {failed === undefined && starting !== undefined && (
        <span title={tooltip} {...props(styles.starting)}>
          <bdi {...props(styles.serverText, truncate)}>Starting {starting.name}…</bdi>
        </span>
      )}
      {failed === undefined && starting === undefined && work !== undefined && (
        <span title={tooltip} {...props(styles.starting, styles.working)}>
          <Loader />
          <bdi {...props(styles.serverText, truncate)}>{workLabel(work.progress)}</bdi>
        </span>
      )}
      {failed === undefined &&
        starting === undefined &&
        work === undefined &&
        missing !== undefined && (
          <Button size="xs" variant="ghost" tone="warning" title={tooltip} onClick={onClick}>
            <bdi {...props(styles.serverText, truncate)}>
              {missing.name} {missing.state === "missing" ? "missing" : "off"}
            </bdi>
          </Button>
        )}
      <Button size="xs" variant="ghost" title={tooltip} onClick={onClick}>
        <span>{language}</span>
      </Button>
    </div>
  );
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
  onOpenLanguageSettings,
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
          <LanguageIndicator
            key={`${folder}\0${activePath}`}
            connection={connection}
            folder={folder}
            path={activePath}
            onClick={onOpenLanguageSettings}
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
  languageGroup: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s0_5,
  },
  starting: {
    display: "inline-flex",
    alignItems: "center",
    paddingInline: space.s1_5,
    color: role.contentTertiary,
  },
  working: {
    gap: space.s1,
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
  serverText: {
    maxWidth: 160,
  },
  tabular: {
    fontVariantNumeric: "tabular-nums",
  },
});
