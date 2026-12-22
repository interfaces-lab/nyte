import { Button } from "@nyte-ai/ui/button";
import { DiagnosticIcon } from "@nyte-ai/ui/editor/diagnostic";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@nyte-ai/ui/menu";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type { DocumentDiagnostics } from "../language/diagnostics.ts";
import type { DiagnosticItem } from "../language/lsp.ts";

const styles = create({
  counts: { display: "inline-flex", alignItems: "center", gap: space.s1 },
  menu: { maxWidth: "min(520px, var(--available-width))" },
  message: { minWidth: 0 },
  item: { display: "flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
});

export function FileProblems({
  problems,
  onGoTo,
}: {
  readonly problems: DocumentDiagnostics;
  readonly onGoTo: (problem: DiagnosticItem) => void;
}): ReactElement {
  const { errors, warnings } = problems;
  const sorted = problems.items.toSorted(
    (left, right) => left.line - right.line || left.column - right.column,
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
              key={`${String(problem.line)}:${String(problem.column)}:${problem.source ?? ""}:${problem.code ?? ""}:${problem.message}`}
              layout="plain"
              title={problem.message}
              meta={`Ln ${String(problem.line)}`}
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
