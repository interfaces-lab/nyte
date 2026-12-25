import { useTerminalDimensions } from "@opentui/solid";
import type { JSX } from "@opentui/solid";
import { createMemo, For, Show } from "solid-js";
import { useApp, useTicker } from "../../app/context.tsx";
import { MARK, MARK_MOONS } from "../../lib/mark.ts";
import { displayWidth } from "../../lib/width.ts";
import { Spans } from "./spans.tsx";
import { Spinner } from "./spinner.tsx";

const MARK_STEP_MS = 400;

const MARK_MIN_WIDTH = 80;

const MARK_MIN_HEIGHT = 30;

const HINTS = [
  { text: "@", key: true },
  { text: " for files · ", key: false },
  { text: "ctrl+k", key: true },
  { text: " for commands", key: false },
] as const;

const HINTS_WIDTH = displayWidth(HINTS.map((hint) => hint.text).join(""));

function mix(from: string, to: string, amount: number): string {
  const channels = [1, 3, 5].map((start) => {
    const low = Number.parseInt(from.slice(start, start + 2), 16);
    const high = Number.parseInt(to.slice(start, start + 2), 16);

    return Math.round(low + (high - low) * amount)
      .toString(16)
      .padStart(2, "0");
  });

  return `#${channels.join("")}`;
}

function Mark(): JSX.Element {
  const app = useApp();
  const tick = useTicker(MARK_STEP_MS);

  const rows = createMemo(() => {
    const { muted, moon } = app.theme();
    const fg = (index: number): string =>
      mix(muted, moon, 1 - ((tick() - index + MARK_MOONS) % MARK_MOONS) * 0.22);

    return MARK.map((runs) => runs.map((run) => ({ fg: fg(run.moon), text: run.text })));
  });

  return (
    <box flexDirection="column" flexShrink={0}>
      <For each={rows()}>
        {(chunks) => (
          <text height={1} wrapMode="none" selectable={false}>
            <Spans chunks={chunks} />
          </text>
        )}
      </For>
    </box>
  );
}

export function Welcome(props: { readonly opening: boolean }): JSX.Element {
  const app = useApp();
  const dimensions = useTerminalDimensions();
  const theme = () => app.theme();

  return (
    <box
      id="welcome"
      position="absolute"
      top={0}
      right={0}
      bottom={0}
      left={0}
      flexDirection="row"
      alignItems="center"
      justifyContent="center"
      gap={5}
    >
      <Show when={dimensions().width >= MARK_MIN_WIDTH && dimensions().height >= MARK_MIN_HEIGHT}>
        <Mark />
      </Show>
      <box flexDirection="column" flexShrink={0} minWidth={HINTS_WIDTH}>
        <text fg={theme().moon}>Welcome to Nyte</text>
        <Show when={!props.opening} fallback={<Spinner color={theme().dim} />}>
          <text wrapMode="none">
            <For each={HINTS}>
              {(hint) => (
                <span style={{ fg: hint.key ? theme().foreground : theme().dim }}>{hint.text}</span>
              )}
            </For>
          </text>
        </Show>
      </box>
    </box>
  );
}
