import type { DebugVariable } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Row } from "@nyte-ai/ui/row";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement, ReactNode } from "react";
import { flushSync } from "react-dom";
import { takesQuestions, VARIABLES, variableKey, WATCHED } from "./debug-program.ts";
import type { DebugProgram, DebugProgramState, Inside } from "./debug-program.ts";
import type { Debugger } from "./debugger.ts";
import { plural } from "./format.ts";
import { debugStyles as styles } from "./debug-panel.stylex.ts";
import { DebugSection as Section } from "./debug-section.tsx";
import { useKeptFocus } from "./keep-focus.ts";

export function Variables({
  debug,
  program,
  state,
}: {
  readonly debug: Debugger;
  readonly program: DebugProgram;
  readonly state: DebugProgramState;
}): ReactElement {
  const { watches } = useSyncExternalStore(debug.breakpoints.subscribe, debug.breakpoints.get);
  const [adding, setAdding] = useState("");
  const field = useRef<HTMLFormElement>(null);

  useKeptFocus(field);
  const { variables } = state;
  const add = (): void => {
    const expression = adding.trim();

    if (expression === "") return;
    debug.breakpoints.watch(expression);
    setAdding("");
    void program.readWatched();
  };

  return (
    <>
      <Section title="Variables">
        <div role="group" aria-label="Variables" {...props(styles.values)}>
          <InsideRows
            program={program}
            state={state}
            inside={variables}
            parent={VARIABLES}
            depth={0}
          />
          {variables.kind === "listed" && variables.variables.length === 0 && (
            <span {...props(text.sm, styles.moreText)}>No variables.</span>
          )}
          {variables.kind === "listed" && variables.cut > 0 && (
            <Button
              size="sm"
              variant="ghost"
              xstyle={styles.start}
              onClick={() => void program.readVariables()}
            >
              {plural(variables.cut, "more variable")}
            </Button>
          )}
        </div>
      </Section>
      <Section title="Watch">
        <div role="group" aria-label="Watch" {...props(styles.values)}>
          {watches.map((expression) => (
            <WatchedRow
              key={expression}
              program={program}
              state={state}
              expression={expression}
              onRemove={() => {
                debug.breakpoints.unwatch(expression);
                void program.readWatched();
              }}
            />
          ))}
          <form
            ref={field}
            {...props(styles.add)}
            onSubmit={(event) => {
              event.preventDefault();
              add();
            }}
          >
            <Input
              size="sm"
              variant="ghost"
              xstyle={styles.fill}
              aria-label="Add a watch expression"
              placeholder="Add an expression. It runs in the program at each stop."
              value={adding}
              onChange={(event) => setAdding(event.currentTarget.value)}
            />
          </form>
        </div>
      </Section>
    </>
  );
}

function WatchedRow({
  program,
  state,
  expression,
  onRemove,
}: {
  readonly program: DebugProgram;
  readonly state: DebugProgramState;
  readonly expression: string;
  readonly onRemove: () => void;
}): ReactElement {
  const all = [...state.watched.values()];
  const index = all.findIndex((held) => held.expression === expression);
  const value = all[index];
  const remove = (
    <Button
      size="2xs"
      variant="ghost"
      iconOnly
      icon="x"
      aria-label={`Remove ${expression} from the watch expressions`}
      onClick={onRemove}
    />
  );

  if (value === undefined || value.error !== undefined) {
    return (
      <ValueLine name={expression} depth={0} title={value?.error} actions={remove}>
        <span {...props(styles.quiet)}>{value?.error ?? "Not evaluated yet"}</span>
      </ValueLine>
    );
  }

  return (
    <VariableRow
      program={program}
      state={state}
      variable={{
        name: expression,
        value: value.value ?? "",
        ...(value.type === undefined ? {} : { type: value.type }),
        ...(value.cut === undefined ? {} : { cut: value.cut }),
        ...(value.ref === undefined ? {} : { ref: value.ref }),
      }}
      path={variableKey(
        WATCHED,
        all.map((held) => ({ name: held.expression, value: "" })),
        index,
      )}
      depth={0}
      actions={remove}
    />
  );
}

function InsideRows({
  program,
  state,
  inside,
  parent,
  parentRef,
  depth,
}: {
  readonly program: DebugProgram;
  readonly state: DebugProgramState;
  readonly inside: Inside | undefined;
  readonly parent: string;
  readonly parentRef?: number | undefined;
  readonly depth: number;
}): ReactElement | null {
  if (inside === undefined || inside.kind === "loading") return null;
  if (inside.kind === "failed") {
    return (
      <ValueLine name="" depth={depth}>
        <span {...props(styles.quiet)}>{inside.why}</span>
      </ValueLine>
    );
  }

  return (
    <>
      {inside.variables.map((variable, index) => {
        const path = variableKey(parent, inside.variables, index);

        return (
          <VariableRow
            key={path}
            program={program}
            state={state}
            variable={variable}
            path={path}
            depth={depth}
            sets={{ ref: parentRef }}
          />
        );
      })}
      {depth > 0 && inside.cut > 0 && (
        <ValueLine name="" depth={depth}>
          <span {...props(styles.quiet)}>{plural(inside.cut, "more")} not listed</span>
        </ValueLine>
      )}
    </>
  );
}

function VariableRow({
  program,
  state,
  variable,
  path,
  depth,
  sets,
  actions,
}: {
  readonly program: DebugProgram;
  readonly state: DebugProgramState;
  readonly variable: DebugVariable;
  readonly path: string;
  readonly depth: number;
  readonly sets?: { readonly ref: number | undefined };
  readonly actions?: ReactNode;
}): ReactElement {
  const [writing, setWriting] = useState<string>();
  const [refused, setRefused] = useState<string>();
  const setter = useRef<HTMLButtonElement>(null);
  const { ref, name } = variable;
  const open = ref !== undefined && state.expanded.has(path);
  const title = `${name}${variable.type === undefined ? "" : ` ${variable.type}`} = ${variable.value}`;

  const write = async (): Promise<void> => {
    if (sets === undefined) return;
    setWriting(
      variable.cut === undefined
        ? variable.value
        : ((await program.wholeValue({ name, ref: sets.ref })) ?? ""),
    );
  };
  const close = (): void => {
    flushSync(() => {
      setWriting(undefined);
      setRefused(undefined);
    });
    setter.current?.focus();
  };
  const assign = async (value: string): Promise<void> => {
    if (sets === undefined) return;
    if (value === writing) {
      close();

      return;
    }
    const why = await program.assign({ name, value, ref: sets.ref });

    if (why === undefined) close();
    else setRefused(why);
  };

  return (
    <>
      <ValueLine
        name={name}
        depth={depth}
        title={title}
        {...(ref === undefined || writing !== undefined
          ? {}
          : { open, onOpenChange: (next: boolean) => program.expand(path, next) })}
        actions={
          actions ??
          (sets !== undefined && writing === undefined && (
            <Button
              ref={setter}
              size="2xs"
              variant="ghost"
              iconOnly
              icon="pencil"
              aria-label={`Set ${name}`}
              title="Set Value"
              disabled={!takesQuestions(state)}
              onClick={() => void write()}
            />
          ))
        }
      >
        {writing === undefined ? (
          <>
            {variable.value}
            {variable.cut !== undefined && (
              <span {...props(styles.quiet)}>… +{variable.cut} bytes</span>
            )}
          </>
        ) : (
          <ValueField name={name} initial={writing} onSubmit={assign} onCancel={close} />
        )}
      </ValueLine>
      {refused !== undefined && (
        <p role="alert" {...props(intent.danger, text.sm, styles.refusal, styles.bad)}>
          Couldn’t set {name}: {refused}
        </p>
      )}
      {open && (
        <InsideRows
          program={program}
          state={state}
          inside={state.insides.get(ref)}
          parent={path}
          parentRef={ref}
          depth={depth + 1}
        />
      )}
    </>
  );
}

function ValueField({
  name,
  initial,
  onSubmit,
  onCancel,
}: {
  readonly name: string;
  readonly initial: string;
  readonly onSubmit: (value: string) => Promise<void>;
  readonly onCancel: () => void;
}): ReactElement {
  const [value, setValue] = useState(initial);
  const form = useRef<HTMLFormElement>(null);

  useKeptFocus(form);

  return (
    <form
      ref={form}
      {...props(styles.writing)}
      onSubmit={(event) => {
        event.preventDefault();
        void onSubmit(value);
      }}
    >
      <Input
        size="sm"
        variant="code"
        xstyle={styles.fill}
        autoFocus
        aria-label={`New value of ${name}, an expression that runs in the program`}
        value={value}
        onChange={(event) => setValue(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== "Escape") return;
          event.preventDefault();
          onCancel();
        }}
      />
    </form>
  );
}

function ValueLine({
  name,
  depth,
  title,
  open,
  onOpenChange,
  actions,
  children,
}: {
  readonly name: string;
  readonly depth: number;
  readonly title?: string | undefined;
  readonly open?: boolean;
  readonly onOpenChange?: (open: boolean) => void;
  readonly actions?: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  const label = (
    <>
      {name !== "" && (
        <span {...props(styles.name)}>
          {name}
          <span {...props(styles.quiet)}> = </span>
        </span>
      )}
      <span {...props(styles.value, truncate)}>{children}</span>
    </>
  );

  return (
    <Row interactive revealActions title={title} xstyle={styles.line(depth)}>
      {onOpenChange === undefined ? (
        <span {...props(text.sm, styles.lineBody, styles.leaf)}>{label}</span>
      ) : (
        <Row.Primary aria-expanded={open} onClick={() => onOpenChange(open !== true)}>
          <span {...props(text.sm, styles.lineBody)}>
            <span {...props(styles.chevron)}>
              <Icon name={open === true ? "chevron-down" : "chevron-right"} size="2xs" />
            </span>
            {label}
          </span>
        </Row.Primary>
      )}
      <Row.Actions>{actions}</Row.Actions>
    </Row>
  );
}
