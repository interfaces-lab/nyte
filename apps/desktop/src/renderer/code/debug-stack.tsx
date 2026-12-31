import type { DebugFrame } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { knownFrames } from "./debug-program.ts";
import type { DebugProgramState } from "./debug-program.ts";
import { placeLabel } from "./debug-text.ts";
import type { Debugger, ShownProgram } from "./debugger.ts";
import { plural } from "./format.ts";
import { debugStyles as styles } from "./debug-panel.stylex.ts";
import { DebugSection as Section } from "./debug-section.tsx";

type Fold = { readonly frame: DebugFrame } | { readonly folded: readonly DebugFrame[] };

function folds(frames: readonly DebugFrame[], place: number | undefined): readonly Fold[] {
  const rows: Fold[] = [];
  let group: DebugFrame[] = [];
  const close = (): void => {
    if (group.length > 0) rows.push({ folded: group });
    group = [];
  };

  for (const frame of frames) {
    const library =
      frame.library === true || frame.path === undefined || frame.path.startsWith("/");

    if (library && frame.index !== place) group.push(frame);
    else {
      close();
      rows.push({ frame });
    }
  }
  close();

  return rows;
}

export function CallStack({
  debug,
  shown,
  state,
  onSelect,
}: {
  readonly debug: Debugger;
  readonly shown: ShownProgram;
  readonly state: DebugProgramState;
  readonly onSelect: (path: string, line: number) => void;
}): ReactElement | null {
  const { program } = shown;
  const { stop, chosen, session, threads } = state;
  const [unfolded, setUnfolded] = useState<ReadonlySet<number>>(new Set());

  if (stop === undefined) return null;
  const frames = knownFrames(state);
  const choose = (frame: DebugFrame): void => {
    const path = debug.pathHere(session, frame.path);

    void program.choose({ thread: chosen.thread, frame: frame.index });
    if (path !== undefined && frame.line !== undefined) {
      onSelect(path, debug.lineNow(path, frame.line) ?? frame.line);
    }
  };
  const row = (frame: DebugFrame): ReactElement => {
    const place = placeLabel(frame.path, frame.line);
    const current = frame.index === chosen.frame;

    return (
      <Row
        key={frame.index}
        interactive
        selected={current}
        title={`${frame.function}\n${frame.path ?? "The adapter knows no file"}${frame.line === undefined ? "" : `:${String(frame.line)}`}`}
      >
        <Row.Primary
          aria-label={`${frame.function}, ${place}`}
          aria-current={current ? "true" : undefined}
          onClick={() => choose(frame)}
        >
          <Row.Label xstyle={[text.sm, styles.mono]}>{frame.function}</Row.Label>
          <Row.Meta>
            <span {...props(text.sm, styles.location)}>{place}</span>
          </Row.Meta>
        </Row.Primary>
      </Row>
    );
  };

  return (
    <>
      <Section title="Call stack">
        <div role="group" aria-label="Call stack" {...props(styles.list)}>
          {folds(frames, stop.unwound === true ? undefined : stop.frames[0]?.index).map((fold) => {
            if ("frame" in fold) return row(fold.frame);
            const first = fold.folded[0]?.index ?? 0;

            return unfolded.has(first) ? (
              fold.folded.map(row)
            ) : (
              <Button
                key={`folded:${String(first)}`}
                size="xs"
                variant="ghost"
                xstyle={styles.start}
                onClick={() => setUnfolded(new Set(unfolded).add(first))}
              >
                {plural(fold.folded.length, "library frame")}
              </Button>
            );
          })}
          {state.framesMore > 0 && state.frames === undefined && (
            <Button
              size="xs"
              variant="ghost"
              xstyle={styles.start}
              onClick={() => void program.readFrames()}
            >
              {plural(state.framesMore, "more frame")}
            </Button>
          )}
          {state.framesMore > 0 && state.frames !== undefined && (
            <span {...props(text.sm, styles.moreText)}>
              {plural(state.framesMore, "more frame")} not listed
            </span>
          )}
        </div>
      </Section>
      <Section
        title="Threads"
        open={state.threadsOpen}
        onOpenChange={(open) => program.openThreads(open)}
      >
        <div role="group" aria-label="Threads" {...props(styles.list)}>
          {threads?.map((thread) => {
            const [top] = thread.frames ?? [];
            const place = top === undefined ? "running" : placeLabel(top.path, top.line);
            const current = thread.id === (chosen.thread ?? stop.thread);

            return (
              <Row
                key={thread.id}
                interactive={thread.status === "stopped"}
                selected={current}
                title={`${thread.name}${thread.reason === undefined ? "" : `, stopped on ${thread.reason}`}`}
              >
                <Row.Primary
                  disabled={thread.status !== "stopped"}
                  aria-current={current ? "true" : undefined}
                  aria-label={`${thread.name}, ${place}${thread.reason === undefined ? "" : `, ${thread.reason}`}`}
                  onClick={() => {
                    void program.choose({ thread: thread.id, frame: top?.index });
                    const path = debug.pathHere(session, top?.path);

                    if (path !== undefined && top?.line !== undefined) {
                      onSelect(path, debug.lineNow(path, top.line) ?? top.line);
                    }
                  }}
                >
                  <Row.Label xstyle={[text.sm, styles.mono]}>{thread.name}</Row.Label>
                  <Row.Meta>
                    <span {...props(text.sm, styles.location)}>
                      {thread.reason === undefined ? place : `${place}, ${thread.reason}`}
                    </span>
                  </Row.Meta>
                </Row.Primary>
              </Row>
            );
          })}
          {state.threadsMore > 0 && (
            <span {...props(text.sm, styles.moreText)}>
              {plural(state.threadsMore, "more thread")} not listed
            </span>
          )}
        </div>
      </Section>
    </>
  );
}
