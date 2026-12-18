import { Button } from "@nyte-ai/ui/button";
import { DiagnosticIcon } from "@nyte-ai/ui/editor/diagnostic";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { LanguageDiagnostic } from "./language-types.ts";

const styles = create({
  counts: { display: "inline-flex", alignItems: "center", gap: space.s1 },
  menu: { maxWidth: "min(520px, var(--available-width))" },
  message: { minWidth: 0 },
  item: { display: "flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
});

/**
 * The file's problems in its status bar: how many errors and warnings its language server reports,
 * and a menu of each that goes to its place.
 */
export function FileProblems({
  problems,
  onGoTo,
}: {
  readonly problems: readonly LanguageDiagnostic[];
  readonly onGoTo: (problem: LanguageDiagnostic) => void;
}): ReactElement {
  const errors = problems.filter((problem) => problem.severity === "error").length;
  const warnings = problems.filter((problem) => problem.severity === "warning").length;

  const sorted = problems.toSorted(
    (left, right) =>
      left.range.start.line - right.range.start.line ||
      left.range.start.utf16Column - right.range.start.utf16Column,
  );

  return (
    <Menu>
      <MenuTrigger
        render={
          <Button size="2xs" variant="ghost" title="Problems">
            <span {...props(srOnly)}>
              {`Problems: ${String(errors)} ${errors === 1 ? "error" : "errors"}, ${String(warnings)} ${warnings === 1 ? "warning" : "warnings"}`}
            </span>
            <span aria-hidden="true" {...props(styles.counts)}>
              <DiagnosticIcon severity="error" />
              {errors}
              <DiagnosticIcon severity="warning" />
              {warnings}
            </span>
          </Button>
        }
      />
      <MenuContent align="end" side="top" xstyle={styles.menu}>
        {sorted.length === 0 ? (
          <MenuItem layout="plain" disabled>
            No Problems in This File
          </MenuItem>
        ) : (
          sorted.map((problem) => (
            <MenuItem
              key={`${String(problem.range.start.line)}:${String(problem.range.start.utf16Column)}:${problem.source ?? ""}:${problem.code ?? ""}:${problem.message}`}
              layout="plain"
              title={problem.message}
              meta={`Ln ${String(problem.range.start.line + 1)}`}
              onClick={() => onGoTo(problem)}
            >
              <span {...props(styles.item)}>
                <DiagnosticIcon severity={problem.severity} />
                <span {...props(truncate, styles.message)}>{problem.message}</span>
              </span>
            </MenuItem>
          ))
        )}
      </MenuContent>
    </Menu>
  );
}
