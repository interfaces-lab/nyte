import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { Index } from "solid-js";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import { fitPowerlineSegments, joinSegments, powerlineSegments } from "../../lib/format.ts";
import type { PowerlineSegment } from "../../lib/format.ts";
import type { CliTheme } from "../../lib/theme.ts";
import { displayWidth } from "../../lib/width.ts";

const LEAD = GLYPHS.rule.repeat(2);

function segmentColor(theme: CliTheme, segment: PowerlineSegment): string {
  switch (segment.tone) {
    case "workspace":
      return theme.path;
    case "model":
      return theme.accent;
    case "effort":
      return theme.thinking;
    case "context":
      return theme.dim;
    case "queue":
      return theme.warning;
    default: {
      const _exhaustive: never = segment.tone;

      return _exhaustive;
    }
  }
}

export function Footer(props: { readonly focused: boolean }): JSX.Element {
  const app = useApp();
  const dimensions = useTerminalDimensions();
  const room = (): number => dimensions().width - 2 - LEAD.length - 2;
  const segments = (): PowerlineSegment[] =>
    fitPowerlineSegments(powerlineSegments(app.screen().powerline), room());
  const rule = (): string => (props.focused ? app.theme().promptBorder : app.theme().warning);

  return (
    <text
      id="powerline"
      height={1}
      flexShrink={0}
      wrapMode="none"
      selectable={false}
      marginLeft={1}
      marginRight={1}
    >
      <span style={{ fg: rule() }}>{LEAD}</span>
      <Index each={segments()}>
        {(segment, index) => (
          <>
            <span style={{ fg: app.theme().muted }}>
              {index === 0 ? " " : ` ${GLYPHS.separator} `}
            </span>
            <span style={{ fg: segmentColor(app.theme(), segment()) }}>{segment().text}</span>
          </>
        )}
      </Index>
      <span style={{ fg: rule() }}>
        {` ${GLYPHS.rule.repeat(Math.max(1, room() + 1 - displayWidth(joinSegments(segments()))))}`}
      </span>
    </text>
  );
}
