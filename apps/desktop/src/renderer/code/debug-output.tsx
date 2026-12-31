import { Button } from "@nyte-ai/ui/button";
import type { DebugValue } from "@nyte-ai/sdk/server";
import { Input } from "@nyte-ai/ui/input";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { takesQuestions, underDebugger } from "./debug-program.ts";
import type { DebugLine, DebugProgram, DebugProgramState } from "./debug-program.ts";
import { placeLabel } from "./debug-text.ts";
import { debugStyles as styles } from "./debug-panel.stylex.ts";
import { useKeptFocus } from "./keep-focus.ts";

export function Output({
  program,
  state,
  onSelect,
}: {
  readonly program: DebugProgram;
  readonly state: DebugProgramState;
  readonly onSelect: (path: string, line: number) => void;
}): ReactElement {
  const live = underDebugger(state);

  return (
    <>
      <span {...props(text.sm, styles.outputTitle)}>Output</span>
      <div {...props(styles.output)}>
        <div role="log" aria-label="Output">
          {state.lines.length === 0 && (
            <span {...props(text.sm, styles.quiet)}>
              {live ? "Nothing printed yet." : "It printed nothing."}
            </span>
          )}
          {state.lines.map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- the output only grows at its end
            <OutputLine key={index} line={line} onSelect={onSelect} />
          ))}
        </div>
      </div>
      {live && <AskField program={program} state={state} />}
    </>
  );
}

function AskField({
  program,
  state,
}: {
  readonly program: DebugProgram;
  readonly state: DebugProgramState;
}): ReactElement {
  const [asking, setAsking] = useState("");
  const form = useRef<HTMLFormElement>(null);

  useKeptFocus(form);

  return (
    <form
      ref={form}
      {...props(styles.ask, hairline.blockStart)}
      onSubmit={(event) => {
        event.preventDefault();
        const expression = asking.trim();

        if (expression === "" || !takesQuestions(state)) return;
        setAsking("");
        void program.evaluate(expression);
      }}
    >
      <Input
        size="sm"
        variant="ghost"
        xstyle={styles.fill}
        aria-label="Evaluate an expression, which runs in the program"
        placeholder={
          takesQuestions(state)
            ? "Evaluate an expression. It runs in the program."
            : "Expressions are evaluated while the program is stopped."
        }
        value={asking}
        onChange={(event) => setAsking(event.currentTarget.value)}
      />
    </form>
  );
}

function OutputLine({
  line,
  onSelect,
}: {
  readonly line: DebugLine;
  readonly onSelect: (path: string, line: number) => void;
}): ReactElement {
  switch (line.kind) {
    case "printed":
      return <pre {...props(text.sm, styles.printed)}>{line.text}</pre>;
    case "cut":
      return <p {...props(text.sm, styles.outputNote)}>{line.text}</p>;
    case "hit":
      return (
        <div {...props(styles.hit)}>
          <Button size="2xs" variant="ghost" onClick={() => onSelect(line.path, line.line)}>
            {placeLabel(line.path, line.line)}
          </Button>
          <span {...props(text.sm, styles.printed)}>{line.text}</span>
        </div>
      );
    case "value":
      return <ValueOutput value={line.value} />;
    default: {
      const exhaustive: never = line;

      return exhaustive;
    }
  }
}

function ValueOutput({ value }: { readonly value: DebugValue }): ReactElement {
  return (
    <div {...props(styles.evaluated)}>
      <span {...props(text.sm, styles.printed, styles.quiet)}>{value.expression}</span>
      {value.error === undefined ? (
        <span {...props(text.sm, styles.printed)}>
          {value.value}
          {value.cut !== undefined && <span {...props(styles.quiet)}>… +{value.cut} bytes</span>}
        </span>
      ) : (
        <span {...props(text.sm, intent.danger, styles.printed, styles.bad)}>{value.error}</span>
      )}
    </div>
  );
}
