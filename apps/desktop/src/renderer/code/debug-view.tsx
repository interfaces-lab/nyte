import type { DebugStop } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Input } from "@nyte-ai/ui/input";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { appearance, motion, role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { create, props } from "@stylexjs/stylex";
import { createContext, use, useId, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { createPortal } from "react-dom";
import { errorMessage } from "../../shared/error-message.ts";
import { adapterFor, MOST_BREAKPOINTS } from "./breakpoints.ts";
import type { Breakpoint } from "./breakpoints.ts";
import { takesQuestions } from "./debug-program.ts";
import { breakpointLabel, stopKey } from "./debug-text.ts";
import { useDebugger } from "./debugger.ts";
import type { BreakpointStatus } from "./debugger.ts";
import type { DocumentDebug, LaneLine } from "./document-debug.ts";
import { baseName } from "./format.ts";
import { gutterSlot } from "../editing/gutter-slots.ts";
import { useTestRuns } from "./test-runs.ts";

export type SendStop = (stop: DebugStop) => Promise<void>;

export const SendStopContext = createContext<SendStop | null>(null);

/** Says that a launch takes no more breakpoints. */
export function sayTooMany(): void {
  toast.add({
    title: "Couldn’t set the breakpoint",
    description: `A folder has at most ${String(MOST_BREAKPOINTS)}. Clear some in the Debug panel.`,
  });
}

/**
 * A breakpoint as it is: filled when it can stop the program or is offered on a line without one,
 * hollow when it can't, grey when it is off. A logpoint is a diamond, one with a condition or a hit
 * count has a bar, and one the adapter moved an arrow to where it went.
 */
export function BreakpointGlyph({
  breakpoint,
  status,
  stopped,
}: {
  readonly breakpoint: Breakpoint | undefined;
  readonly status: BreakpointStatus | undefined;
  readonly stopped?: LaneLine["stopped"];
}): ReactElement {
  const state = status?.state ?? "set";
  const hollow = state === "unbound" || state === "moved";
  const shape = hollow ? { fill: "none", stroke: "currentColor" } : { fill: "currentColor" };

  return (
    <svg viewBox="0 0 16 14" aria-hidden="true" {...props(styles.glyph)}>
      {stopped !== undefined && (
        <path
          d="M1 2.5h8.2L14.5 7l-5.3 4.5H1z"
          strokeWidth="1.25"
          strokeLinejoin="round"
          {...props(styles.arrow, stopped === "caller" && styles.arrowCaller)}
        />
      )}
      {(breakpoint !== undefined || stopped === undefined) && (
        <g
          {...props(
            state !== "disabled" && intent.danger,
            state === "disabled" ? styles.off : styles.on,
          )}
        >
          {breakpoint?.log === undefined ? (
            <circle cx="7" cy="7" r={hollow ? 3.75 : 4.25} strokeWidth="1.25" {...shape} />
          ) : (
            <path d="M7 2.2 11.8 7 7 11.8 2.2 7z" strokeWidth="1.25" {...shape} />
          )}
          {state === "moved" ? (
            <path d="M7 5.2v3.4M5.6 7.4 7 8.8l1.4-1.4" fill="none" stroke="currentColor" />
          ) : (
            (breakpoint?.condition !== undefined || breakpoint?.hits !== undefined) && (
              <path
                d="M5 7h4"
                strokeWidth="1.5"
                {...props(hollow ? styles.bar : styles.barFilled)}
              />
            )
          )}
        </g>
      )}
    </svg>
  );
}

function LaneControl({
  session,
  line,
  held,
}: {
  readonly session: DocumentDebug;
  readonly line: number;
  readonly held: LaneLine;
}): ReactElement | null {
  const { debug, state } = useDebugger();

  if (debug === null) return null;
  const { breakpoint, status, stopped } = held;
  const said = breakpointLabel(line, breakpoint, status);
  const label =
    stopped === undefined
      ? said
      : `${said}. ${stopped === "here" ? "The program is stopped here" : "The chosen frame is here"}`;
  const runsTo = state.now !== undefined && takesQuestions(state.now);

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={
          <Button
            size="2xs"
            variant="ghost"
            iconOnly
            tabIndex={-1}
            aria-label={label}
            title={label}
            onClick={() => {
              if (!session.toggle(line)) sayTooMany();
            }}
          >
            <BreakpointGlyph breakpoint={breakpoint} status={status} stopped={stopped} />
          </Button>
        }
      />
      <ContextMenuContent aria-label={`Breakpoint on line ${String(line)}`}>
        {breakpoint === undefined ? (
          <>
            <ContextMenuItem
              meta="F9"
              onClick={() => {
                if (!session.toggle(line)) sayTooMany();
              }}
            >
              Set Breakpoint
            </ContextMenuItem>
            <ContextMenuItem meta="⇧F9" onClick={() => session.edit(line)}>
              Set Conditional Breakpoint…
            </ContextMenuItem>
          </>
        ) : (
          <>
            <ContextMenuItem meta="⇧F9" onClick={() => session.edit(line)}>
              Edit Breakpoint…
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() =>
                debug.breakpoints.enable(new Set([breakpoint.id]), breakpoint.disabled === true)
              }
            >
              {breakpoint.disabled === true ? "Enable Breakpoint" : "Disable Breakpoint"}
            </ContextMenuItem>
            <ContextMenuItem meta="F9" onClick={() => session.toggle(line)}>
              Clear Breakpoint
            </ContextMenuItem>
          </>
        )}
        {runsTo && (
          <>
            <ContextMenuSeparator />
            <ContextMenuItem onClick={() => void debug.runTo(session.path, line)}>
              Run to Line {line}
            </ContextMenuItem>
          </>
        )}
      </ContextMenuContent>
    </ContextMenu>
  );
}

/** The breakpoints in view and the place the program is stopped, in the gutter's own lane. */
export function GutterBreakpoints({
  session,
}: {
  readonly session: DocumentDebug;
}): ReactElement | null {
  const { host, lines, pointed, drawn } = useSyncExternalStore(session.subscribe, session.get);

  if (host === undefined) return null;
  const shown = new Map(lines);

  if (pointed !== undefined && !shown.has(pointed)) shown.set(pointed, {});

  return createPortal(
    [...shown]
      .filter(([line]) => drawn.has(line))
      .map(([line, held]) => (
        <div
          key={line}
          slot={gutterSlot("debug", line)}
          {...props(
            styles.lane,
            held.breakpoint === undefined && held.stopped === undefined
              ? styles.offered
              : styles.held,
          )}
        >
          <LaneControl session={session} line={line} held={held} />
        </div>
      )),
    host,
  );
}

/** The fields of a line's breakpoint, under the line. */
export function BreakpointFields({
  session,
  line,
}: {
  readonly session: DocumentDebug;
  readonly line: number;
}): ReactElement | null {
  const { editing } = useSyncExternalStore(session.subscribe, session.get);
  const { debug } = useDebugger();
  const held =
    debug === null || editing === undefined
      ? undefined
      : debug.breakpoints.at(session.path, editing);

  if (editing !== line || debug === null) return null;

  return (
    <BreakpointForm
      line={line}
      held={held}
      onCancel={() => session.edit(undefined)}
      onSave={(details) => {
        if (!session.save(line, details)) sayTooMany();
      }}
    />
  );
}

function BreakpointForm({
  line,
  held,
  onSave,
  onCancel,
}: {
  readonly line: number;
  readonly held: Breakpoint | undefined;
  readonly onSave: (details: Pick<Breakpoint, "condition" | "hits" | "log">) => void;
  readonly onCancel: () => void;
}): ReactElement {
  const id = useId();
  const [condition, setCondition] = useState(held?.condition ?? "");
  const [hits, setHits] = useState(held?.hits === undefined ? "" : String(held.hits));
  const [log, setLog] = useState(held?.log ?? "");
  const count = hits.trim() === "" ? undefined : Number(hits);
  const wrong = count !== undefined && (!Number.isSafeInteger(count) || count < 1);

  const field = (
    name: string,
    value: string,
    set: (value: string) => void,
    placeholder: string,
  ): ReactElement => (
    <div {...props(styles.field)}>
      <label htmlFor={`${id}-${name}`} {...props(text.sm, styles.fieldLabel)}>
        {name}
      </label>
      <Input
        id={`${id}-${name}`}
        size="sm"
        variant="code"
        autoFocus={name === "Condition"}
        placeholder={placeholder}
        value={value}
        {...(name === "Hit count" && wrong ? { state: "invalid" as const } : {})}
        onChange={(event) => set(event.currentTarget.value)}
      />
    </div>
  );

  return (
    <form
      data-review-ui=""
      aria-label={`Breakpoint on line ${String(line)}`}
      onSubmit={(event) => {
        event.preventDefault();
        if (wrong) return;
        onSave({
          ...(condition.trim() === "" ? {} : { condition: condition.trim() }),
          ...(count === undefined ? {} : { hits: count }),
          ...(log.trim() === "" ? {} : { log: log.trim() }),
        });
      }}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onCancel();
      }}
      {...props(styles.form, hairline.ring)}
    >
      {field("Condition", condition, setCondition, "Stops when true, such as i == 2")}
      {field("Hit count", hits, setHits, "Stops at this hit, such as 3")}
      {field("Log message", log, setLog, "Logs and runs on, such as total={sum}")}
      <div {...props(styles.formEnd)}>
        <span {...props(text.sm, styles.quiet)}>
          Conditions and {"{expressions}"} run in the program.
        </span>
        <Button size="xs" variant="ghost" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="xs" variant="outline" type="submit">
          {held === undefined ? "Set Breakpoint" : "Save Breakpoint"}
        </Button>
      </div>
    </form>
  );
}

/** Debugs a file: its tests when it has some, and else the file as a program. */
export function FileDebug({ path }: { readonly path: string }): ReactElement | null {
  const { debug, state } = useDebugger();
  const file = useTestRuns().state.files.get(path);
  const adapter = adapterFor(state.adapters, path);

  if (debug === null || adapter === undefined) return null;
  const tests = (file?.tests.length ?? 0) > 0;

  if (!adapter.launches.includes(tests ? "test" : "program")) return null;
  const label = tests ? `Debug Tests in ${baseName(path)}` : `Debug ${baseName(path)}`;

  return (
    <Button
      size="xs"
      iconOnly
      icon="bug"
      aria-label={label}
      title={`${label} (F5)`}
      onClick={() =>
        void debug.launch(
          tests
            ? {
                kind: "test",
                path,
                ...(file?.run === undefined
                  ? {}
                  : { test: { name: baseName(path), run: file.run } }),
              }
            : { kind: "program", path },
        )
      }
    />
  );
}

/** Puts the stop that is shown in the docked chat as the owner's message, once. */
export function SendStopButton({ stop }: { readonly stop: DebugStop }): ReactElement | null {
  const send = use(SendStopContext);
  const { state } = useDebugger();
  const [sending, setSending] = useState(false);
  const session = state.now?.session;

  if (send === null || session === undefined) return null;
  if (state.sent.has(stopKey(session, stop))) {
    return (
      <span role="status" {...props(text.sm, styles.quiet)}>
        Sent to agent
      </span>
    );
  }

  const sendIt = async (): Promise<void> => {
    setSending(true);

    try {
      await send(stop);
    } catch (cause: unknown) {
      toast.add({
        type: "error",
        title: "Couldn’t send the stop",
        description: errorMessage(cause),
      });
    }

    setSending(false);
  };

  return (
    <Button size="sm" variant="ghost" loading={sending} onClick={() => void sendIt()}>
      Send to Agent
    </Button>
  );
}

const styles = create({
  glyph: { display: "block", flexShrink: 0, width: glyph.md, height: glyph.sm },
  on: { color: role.contentAccent },
  off: { color: role.contentTertiary },
  bar: { stroke: "currentColor" },
  barFilled: { stroke: role.bgBase },
  arrow: {
    fill: `color-mix(in lab, transparent 60%, ${appearance.focusColor})`,
    stroke: appearance.focusColor,
  },
  arrowCaller: { fill: "none" },
  lane: {
    "--_ghost-layer": "none",
    "--_ghost-fill": "transparent",
    transitionProperty: "opacity",
    transitionDuration: {
      default: motion.durationFast,
      ":active": "0s",
      "@media (prefers-reduced-motion: reduce)": "0s",
    },
    transitionTimingFunction: motion.easeOut,
  },
  offered: { opacity: { default: 0.7, ":active": 0.45 } },
  held: { opacity: { default: 1, ":active": 0.6 } },
  form: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    maxWidth: 560,
    marginBlock: space.s1,
    marginInlineStart: space.s2,
    paddingBlock: space.s2,
    paddingInline: space.s2,
    borderRadius: radius.control,
    backgroundColor: role.fillTertiary,
    fontFamily: type.fontSans,
    whiteSpace: "normal",
  },
  field: { display: "grid", gridTemplateColumns: "96px 1fr", alignItems: "center" },
  fieldLabel: { color: role.contentSecondary },
  formEnd: { display: "flex", alignItems: "center", gap: space.s1 },
  quiet: { color: role.contentTertiary, marginInlineEnd: "auto", whiteSpace: "nowrap" },
});
