import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import { fitPowerlineSegments, joinSegments, powerlineSegments } from "../../lib/format.ts";
import { displayWidth, truncateDisplay } from "../../lib/width.ts";

const LEAD = GLYPHS.rule.repeat(2);

export function Footer(props: { readonly focused: boolean }): JSX.Element {
  const app = useApp();
  const dimensions = useTerminalDimensions();
  const room = (): number => dimensions().width - 2 - LEAD.length - 2;
  const caption = (): string =>
    truncateDisplay(
      joinSegments(fitPowerlineSegments(powerlineSegments(app.screen().powerline), room())),
      room(),
    );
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
      <span style={{ fg: app.theme().dim }}>{caption()}</span>
      <span style={{ fg: rule() }}>
        {` ${GLYPHS.rule.repeat(Math.max(1, room() + 1 - displayWidth(caption())))}`}
      </span>
    </text>
  );
}
