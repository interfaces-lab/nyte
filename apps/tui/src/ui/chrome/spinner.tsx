import type { JSX } from "@opentui/solid";
import { useApp, useTicker } from "../../app/context.tsx";
import { SPINNER_FRAMES, SPINNER_INTERVAL_MS } from "../../lib/constants.ts";

export function Spinner(props: { readonly color?: string }): JSX.Element {
  const { theme } = useApp();
  const tick = useTicker(SPINNER_INTERVAL_MS);

  return (
    <text fg={props.color ?? theme().running} selectable={false} wrapMode="none" flexShrink={0}>
      {SPINNER_FRAMES[tick() % SPINNER_FRAMES.length]}
    </text>
  );
}
