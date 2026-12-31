import { Button } from "@nyte-ai/ui/button";
import { Checkbox, CheckboxField } from "@nyte-ai/ui/checkbox";
import { Row } from "@nyte-ai/ui/row";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { breakpointDetail } from "./breakpoints.ts";
import { underDebugger } from "./debug-program.ts";
import { placeLabel, statusLabel } from "./debug-text.ts";
import { BreakpointGlyph } from "./debug-view.tsx";
import { useDebugger } from "./debugger.ts";
import type { Debugger } from "./debugger.ts";
import { debugStyles as styles } from "./debug-panel.stylex.ts";
import { DebugSection as Section } from "./debug-section.tsx";

const NEVER = () => () => undefined;

export function BreakpointList({
  debug,
  open,
  onSelect,
}: {
  readonly debug: Debugger;
  readonly open: boolean;
  readonly onSelect: (path: string, line: number) => void;
}): ReactElement | null {
  const { state } = useDebugger();
  const { breakpoints } = useSyncExternalStore(debug.breakpoints.subscribe, debug.breakpoints.get);
  const program = state.shown?.program;
  const held = useSyncExternalStore(program?.subscribe ?? NEVER, () => program?.get());
  const { others } = state;
  const chats = state.shown?.chat !== undefined || state.shown?.handed === true;
  const exceptions = held?.exceptions ?? [];
  const live = held !== undefined && underDebugger(held) && held.session.status !== "starting";
  const [shown, setShown] = useState(open);
  const sorted = breakpoints.toSorted(
    (left, right) => left.path.localeCompare(right.path) || left.line - right.line,
  );
  const all = new Set(breakpoints.map((row) => row.id));

  if (breakpoints.length === 0 && !live) return null;

  return (
    <Section
      title={`Breakpoints${breakpoints.length === 0 ? "" : ` ${String(breakpoints.length)}`}`}
      open={shown}
      onOpenChange={(next) => {
        setShown(next);
        if (next && live && held.exceptions === undefined) void program?.readExceptions();
      }}
    >
      {live && exceptions.length === 0 && (
        <Button
          size="sm"
          variant="ghost"
          xstyle={styles.start}
          onClick={() => void program?.readExceptions()}
        >
          Choose Exceptions…
        </Button>
      )}
      {live && exceptions.length > 0 && (
        <div role="group" aria-label="Exceptions to stop at" {...props(styles.exceptions)}>
          {exceptions.map((row) => (
            <CheckboxField
              key={row.filter}
              label={row.label ?? row.filter}
              {...(row.description === undefined ? {} : { title: row.description })}
              checked={row.stops}
              onCheckedChange={(stops) =>
                void debug.stopAt(
                  exceptions
                    .filter((other) => (other === row ? stops : other.stops))
                    .map((other) => other.filter),
                )
              }
            />
          ))}
        </div>
      )}
      {others.length > 0 && (
        <div
          role="group"
          aria-label={chats ? "The chat’s breakpoints" : "Breakpoints set in another window"}
          {...props(styles.list)}
        >
          {others.map((row) => (
            <Row key={`${row.path}:${String(row.line)}`} revealActions>
              <Row.Label xstyle={[text.sm, styles.mono]}>
                {placeLabel(row.path, row.line)}
              </Row.Label>
              <Row.Meta>
                {row.bound
                  ? chats
                    ? "the chat’s"
                    : "set in another window"
                  : `not bound: ${row.message ?? "no reason given"}`}
              </Row.Meta>
              {state.shown?.own === true && (
                <Row.Actions>
                  <Button
                    size="2xs"
                    variant="ghost"
                    iconOnly
                    icon="x"
                    aria-label={`Clear breakpoint at ${row.path}:${String(row.line)}`}
                    onClick={() => void debug.clear(row)}
                  />
                </Row.Actions>
              )}
            </Row>
          ))}
        </div>
      )}
      <div role="group" aria-label="Breakpoints" {...props(styles.list)}>
        {sorted.map((breakpoint) => {
          const status = state.statuses.get(breakpoint.id);
          const place = `${breakpoint.path}:${String(breakpoint.line)}`;
          const said = [breakpointDetail(breakpoint), statusLabel(status)]
            .filter((part) => part !== undefined && part !== "")
            .join(", ");
          const ids = new Set([breakpoint.id]);

          return (
            <Row key={breakpoint.id} interactive revealActions title={`${place}\n${said}`}>
              <Row.Leading>
                <Checkbox
                  aria-label={`Stop at ${place}`}
                  checked={breakpoint.disabled !== true}
                  onCheckedChange={(on) => debug.breakpoints.enable(ids, on)}
                />
              </Row.Leading>
              <Row.Primary
                aria-label={`${place}${said === "" ? "" : `, ${said}`}`}
                onClick={() => onSelect(breakpoint.path, breakpoint.line)}
              >
                <BreakpointGlyph breakpoint={breakpoint} status={status} />
                <Row.Label xstyle={[text.sm, styles.mono]}>
                  {placeLabel(breakpoint.path, breakpoint.line)}
                </Row.Label>
                <span {...props(text.sm, styles.quiet, truncate)}>{said}</span>
              </Row.Primary>
              <Row.Actions>
                <Button
                  size="2xs"
                  variant="ghost"
                  iconOnly
                  icon="x"
                  aria-label={`Clear breakpoint at ${place}`}
                  onClick={() => debug.breakpoints.remove(ids)}
                />
              </Row.Actions>
            </Row>
          );
        })}
      </div>
      {breakpoints.length > 1 && (
        <div {...props(styles.listEnd)}>
          <Button
            size="sm"
            variant="ghost"
            onClick={() =>
              debug.breakpoints.enable(
                all,
                breakpoints.every((row) => row.disabled === true),
              )
            }
          >
            {breakpoints.every((row) => row.disabled === true) ? "Enable All" : "Disable All"}
          </Button>
          <Button size="sm" variant="ghost" onClick={() => debug.breakpoints.remove(all)}>
            Clear All
          </Button>
        </div>
      )}
    </Section>
  );
}
