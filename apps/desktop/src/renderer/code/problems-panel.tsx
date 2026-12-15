import { Button } from "@nyte-ai/ui/button";
import { DiagnosticIcon } from "@nyte-ai/ui/editor/diagnostic";
import type { DiagnosticSeverity } from "@nyte-ai/ui/editor/diagnostic";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { baseName } from "./format.ts";

export type ProblemSeverity = DiagnosticSeverity;

export interface ProblemEntry {
  readonly path: string;
  readonly line: number;
  readonly column: number;
  readonly severity: ProblemSeverity;
  readonly message: string;
  readonly source?: string | null;
  readonly code?: string | null;
}

export interface ProblemsPanelProps {
  readonly diagnostics: readonly ProblemEntry[];
  readonly onSelect: (path: string, line: number) => void;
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

export function ProblemsPanel({
  diagnostics,
  onSelect,
  onClose,
}: ProblemsPanelProps): ReactElement {
  const [filter, setFilter] = useState<ProblemFilter>("all");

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

      <div {...props(styles.list)}>
        {visible.length === 0 ? (
          <p {...props(text.sm, styles.empty)}>
            {diagnostics.length === 0
              ? "No problems in open files."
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
                title={`${entry.message} — ${fullLocation}`}
              >
                <Row.Primary
                  aria-label={`${entry.severity}: ${entry.message}, ${fullLocation}`}
                  onClick={() => onSelect(entry.path, entry.line)}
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
    backgroundColor: role.surfaceMaterial,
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
