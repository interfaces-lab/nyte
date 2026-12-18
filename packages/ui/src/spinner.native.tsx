import type { ReactElement } from "react";
import { css, html } from "react-strict-dom";

import { SPINNER_CELL, SPINNER_CELLS, SPINNER_SIZE } from "./spinner-frames.ts";
import type { SpinnerOptions } from "./spinner.types.ts";
import { glyph, role, space } from "./tokens.native.ts";
import { useTick } from "./use-tick.native.ts";

export type { SpinnerSize } from "./spinner.types.ts";

const FRAME_COUNT = 16;

const LOOP_MS = 1600;

const STILL_FRAME = 6;

const EARTHSHINE = 0.26;

const REDUCED = "@media (prefers-reduced-motion: reduce)";

const percent = (units: number) => `${(units / SPINNER_SIZE) * 100}%`;

const styles = css.create({
  root: { position: "relative", flexShrink: 0 },
  cell: {
    position: "absolute",
    width: percent(SPINNER_CELL),
    height: percent(SPINNER_CELL),
    backgroundColor: role.contentSecondary,
  },
  at: (left: string, top: string) => ({ left, top }),
});

const litNow = css.create({
  litStill: { opacity: 1 },
  dimStill: { opacity: { default: 1, [REDUCED]: EARTHSHINE } },
});

const dimNow = css.create({
  litStill: { opacity: { default: EARTHSHINE, [REDUCED]: 1 } },
  dimStill: { opacity: EARTHSHINE },
});

const sizes = css.create({
  xs: { width: glyph.xs, height: glyph.xs },
  sm: { width: glyph.sm, height: glyph.sm },
  md: { width: glyph.md, height: glyph.md },
  lg: { width: glyph.lg, height: glyph.lg },
  xl: { width: space.s6, height: space.s6 },
  "2xl": { width: space.s8, height: space.s8 },
});

/**
 * A moon that cycles through its phases while an AI agent works, in the secondary text colour.
 * Every spinner on screen runs in the same phase.
 */
export function Spinner({ size = "md", label }: SpinnerOptions): ReactElement {
  const frame = useTick(LOOP_MS / FRAME_COUNT) % FRAME_COUNT;
  const a11y =
    label === undefined
      ? ({ "aria-hidden": true } as const)
      : ({ role: "status", "aria-label": label } as const);

  return (
    <html.div {...a11y} style={[styles.root, sizes[size]]}>
      {SPINNER_CELLS.map((cell) => (
        <html.div
          key={`${cell.left}-${cell.top}`}
          style={[
            styles.cell,
            styles.at(percent(cell.left), percent(cell.top)),
            (cell.lit[frame] ? litNow : dimNow)[cell.lit[STILL_FRAME] ? "litStill" : "dimStill"],
          ]}
        />
      ))}
    </html.div>
  );
}
