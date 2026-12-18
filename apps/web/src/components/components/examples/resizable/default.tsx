import { ResizeHandle } from "@nyte-ai/ui/resizable";
import type { ResizeStep } from "@nyte-ai/ui/resizable";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";

const MIN = 120;
const MAX = 280;
const DEFAULT = 180;

const clamp = (width: number) => Math.min(MAX, Math.max(MIN, Math.round(width)));

export function Component() {
  const [width, setWidth] = useState(DEFAULT);
  const [dragged, setDragged] = useState<number>();
  const shown = dragged ?? width;

  const step = (input: ResizeStep) =>
    setWidth(
      input.kind === "start"
        ? MIN
        : input.kind === "end"
          ? MAX
          : clamp(width + input.direction * (input.large ? 40 : 10)),
    );

  return (
    <div {...props(text.sm, hairline.ring, styles.frame)}>
      <div {...props(styles.sidebar, styles.width(shown))}>
        Sidebar
        <ResizeHandle
          orientation="vertical"
          label="Resize sidebar"
          value={{ now: shown, min: MIN, max: MAX }}
          rule="always"
          title="Drag to resize. Double-click to reset."
          xstyle={styles.handle}
          onDrag={(delta) => setDragged(clamp(width + delta))}
          onDragEnd={(commit, delta) => {
            setDragged(undefined);

            if (commit) setWidth(clamp(width + delta));
          }}
          onStep={step}
          onReset={() => setWidth(DEFAULT)}
        />
      </div>
      <div {...props(styles.content)}>Content</div>
    </div>
  );
}

const styles = create({
  frame: {
    display: "flex",
    width: 480,
    height: 160,
    overflow: "clip",
    borderRadius: radius.card,
    color: role.contentSecondary,
  },
  sidebar: {
    position: "relative",
    flexShrink: 0,
    padding: space.s3,
    backgroundColor: role.bgMuted,
  },
  width: (width: number) => ({ width }),
  handle: {
    insetBlock: 0,
    insetInlineEnd: `calc(${space.s2} / -2)`,
    width: space.s2,
  },
  content: { flex: 1, padding: space.s3 },
});
