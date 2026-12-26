import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { DiagnosticIcon } from "@nyte-ai/ui/editor/diagnostic";
import { Row } from "@nyte-ai/ui/row";
import { Loader } from "@nyte-ai/ui/loader";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useEffect, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { baseName } from "./format.ts";
import { ProblemsCheck } from "./problems.ts";
import type { Problem, ProblemsState } from "./problems.ts";

type ProblemEntry = Problem;

type ProblemSeverity = Problem["severity"];

interface ProblemsSource {
  readonly connection: Connection;
  readonly folder: string;
  readonly paths: readonly string[];
  readonly diagnostics: readonly ProblemEntry[];
}

interface ProblemsPanelProps extends ProblemsSource {
  readonly onSelect: (path: string, line: number, column: number) => void;
  readonly onClose: () => void;
}

type ProblemFilter = "all" | "errors" | "warnings";

const SEVERITY_RANK: Readonly<Record<ProblemSeverity, number>> = {
  error: 0,
  warning: 1,
  information: 2,
  hint: 3,
};

function matchesFilter(entry: ProblemEntry, filter: ProblemFilter): boolean {
  switch (filter) {
    case "all":
      return true;
    case "errors":
      return entry.severity === "error";
    case "warnings":
      return entry.severity === "warning";
    default: {
      const exhaustive: never = filter;

      return exhaustive;
    }
  }
}

function compareProblems(left: ProblemEntry, right: ProblemEntry): number {
  const rankDiff = SEVERITY_RANK[left.severity] - SEVERITY_RANK[right.severity];

  if (rankDiff !== 0) return rankDiff;
  const pathDiff = left.path.localeCompare(right.path);

  if (pathDiff !== 0) return pathDiff;
  if (left.line !== right.line) return left.line - right.line;

  return left.column - right.column;
}

function formatSourceCode(
  source: string | null | undefined,
  code: string | null | undefined,
): string | null {
  const cleanSource = source !== null && source !== undefined && source.length > 0 ? source : null;
  const cleanCode = code !== null && code !== undefined && code.length > 0 ? code : null;

  if (cleanSource !== null && cleanCode !== null) return `${cleanSource}(${cleanCode})`;

  return cleanSource ?? cleanCode;
}

function useSameList<Item>(list: readonly Item[]): readonly Item[] {
  const [held, setHeld] = useState(list);

  if (held.length === list.length && held.every((item, index) => item === list[index])) return held;
  setHeld(list);

  return list;
}

function useProblems(source: ProblemsSource): ProblemsState {
  const { connection, folder } = source;
  const paths = useSameList(source.paths);
  const diagnostics = useSameList(source.diagnostics);
  const checks = connection.supports("code.check");
  const [check] = useState(() => new ProblemsCheck(connection, folder));
  const state = useSyncExternalStore(check.subscribe, check.get);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- The check is a call to the server, asked again when the open files or what their language servers report change.
  useEffect(() => {
    if (checks) check.update(paths, diagnostics);
  }, [checks, check, paths, diagnostics]);
  useMountEffect(() => () => check.stop());

  return checks ? state : { checked: { problems: diagnostics, note: undefined }, waiting: false };
}

export function ProblemsPanel({ onSelect, onClose, ...source }: ProblemsPanelProps): ReactElement {
  const [filter, setFilter] = useState<ProblemFilter>("all");
  const { checked, waiting } = useProblems(source);
  const diagnostics = checked?.problems ?? [];

  const errorCount = diagnostics.filter((entry) => entry.severity === "error").length;
  const warningCount = diagnostics.filter((entry) => entry.severity === "warning").length;
  const visible = diagnostics
    .filter((entry) => matchesFilter(entry, filter))
    .toSorted(compareProblems);

  return (
    <section aria-label="Problems" {...props(styles.root, hairline.blockStart)}>
      <header {...props(styles.header, hairline.blockEnd)}>
        <div {...props(styles.headerStart)}>
          <span {...props(text.sm, styles.heading)}>Problems</span>
          <ToggleGroup
            aria-label="Filter problems"
            value={[filter]}
            onValueChange={(value) => {
              const next = value[0];

              if (next === "all" || next === "errors" || next === "warnings") setFilter(next);
            }}
          >
            <Toggle value="all" size="sm">
              All
              {diagnostics.length > 0 && <span {...props(styles.count)}>{diagnostics.length}</span>}
            </Toggle>
            <Toggle value="errors" size="sm">
              Errors
              {errorCount > 0 && (
                <span {...props(intent.danger, styles.count, styles.countTinted)}>
                  {errorCount}
                </span>
              )}
            </Toggle>
            <Toggle value="warnings" size="sm">
              Warnings
              {warningCount > 0 && (
                <span {...props(intent.warning, styles.count, styles.countTinted)}>
                  {warningCount}
                </span>
              )}
            </Toggle>
          </ToggleGroup>
          {waiting && checked !== undefined && (
            <span role="status" {...props(text.sm, styles.checking)}>
              <Loader />
              Checking…
            </span>
          )}
        </div>
        <Button
          size="sm"
          variant="ghost"
          iconOnly
          icon="chevron-down"
          aria-label="Hide Problems"
          onClick={onClose}
        />
      </header>

      {checked?.note !== undefined && (
        <p role="note" {...props(text.sm, styles.note, hairline.blockEnd)}>
          {checked.note}
        </p>
      )}
      <div aria-busy={checked === undefined} {...props(styles.list)}>
        {checked === undefined ? (
          waiting && (
            <p role="status" {...props(text.sm, styles.empty, styles.checking)}>
              <Loader />
              Checking open files…
            </p>
          )
        ) : diagnostics.length === 0 && checked.nothing === true ? null : visible.length === 0 ? (
          <p {...props(text.sm, styles.empty)}>
            {diagnostics.length === 0
              ? checked.note === undefined
                ? "No problems in open files."
                : "No problems in the files that were checked."
              : filter === "errors"
                ? "No errors."
                : "No warnings."}
          </p>
        ) : (
          visible.map((entry, index) => {
            const origin = formatSourceCode(entry.source, entry.code);
            const location = `${baseName(entry.path)}:${String(entry.line)}`;
            const fullLocation = `${entry.path}:${String(entry.line)}:${String(entry.column)}`;

            return (
              <Row
                key={`${entry.path}:${String(entry.line)}:${String(entry.column)}:${entry.severity}:${String(index)}`}
                interactive
                title={`${entry.message}\n${fullLocation}`}
              >
                <Row.Primary
                  aria-label={`${entry.severity}: ${entry.message}, ${fullLocation}`}
                  onClick={() => onSelect(entry.path, entry.line, entry.column)}
                >
                  <Row.Leading>
                    <DiagnosticIcon severity={entry.severity} size="sm" />
                  </Row.Leading>
                  <Row.Label>{entry.message}</Row.Label>
                  {origin !== null && <span {...props(styles.origin, truncate)}>{origin}</span>}
                  <Row.Meta>
                    <span {...props(styles.location)}>{location}</span>
                  </Row.Meta>
                </Row.Primary>
              </Row>
            );
          })
        )}
      </div>
    </section>
  );
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    flex: 1,
    color: role.contentPrimary,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    minHeight: control.heightLg,
    paddingBlock: space.s1,
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s1_5,
    flexShrink: 0,
  },
  headerStart: {
    display: "flex",
    alignItems: "center",
    gap: space.s2_5,
    minWidth: 0,
  },
  heading: {
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
    flexShrink: 0,
  },
  count: {
    marginInlineStart: space.s1,
    color: role.contentTertiary,
    fontVariantNumeric: "tabular-nums",
  },
  countTinted: { color: role.contentAccent },
  checking: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    flexShrink: 0,
    color: role.contentSecondary,
  },
  list: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: space.s1_5,
    gap: space.px,
  },
  note: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    flexShrink: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
  },
  origin: {
    flexShrink: 1,
    maxWidth: 160,
    color: role.contentTertiary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  location: {
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  empty: {
    margin: 0,
    paddingBlock: space.s4,
    paddingInline: space.s3,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
});
