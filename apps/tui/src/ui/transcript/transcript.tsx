import type { ScrollBoxRenderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createMemo, For, onCleanup, onMount, Show } from "solid-js";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import { createKeyed } from "../keyed.ts";
import { Column } from "./block.tsx";
import { TurnView } from "./turn.tsx";

export function Transcript(): JSX.Element {
  const app = useApp();
  const { theme, screen } = app;
  let box: ScrollBoxRenderable | undefined;
  const transcript = createMemo(() => screen().transcript);
  const expanded = createMemo(() => screen().expanded);
  const turns = createKeyed(
    () => transcript().turns,
    (turn) => turn.key,
  );

  onMount(() => {
    const detach = app.attach.scroll((to) => {
      if (box === undefined) return;

      if (to === "latest") box.scrollTo(box.scrollHeight);
      else box.scrollBy((to === "page-up" ? -1 : 1) * Math.max(1, box.viewport.height - 2));
    });

    onCleanup(detach);
  });

  return (
    <scrollbox
      id="transcript"
      ref={(node) => {
        box = node;
        const bar = node.verticalScrollBar;

        bar.position = "absolute";
        bar.visible = false;
        bar.onChange = () => {
          bar.visible = bar.scrollPosition + bar.viewportSize < bar.scrollSize - 1;
        };
      }}
      stickyScroll
      stickyStart="bottom"
      scrollX={false}
      scrollY
      flexGrow={1}
      minHeight={0}
      paddingTop={1}
      paddingLeft={1}
      paddingRight={1}
      paddingBottom={1}
      verticalScrollbarOptions={{
        trackOptions: {
          backgroundColor: theme().scrollbarTrack,
          foregroundColor: theme().scrollbarThumb,
        },
      }}
    >
      <Column>
        <Show when={transcript().earlier}>
          <text fg={theme().dim} selectable={false} wrapMode="none">
            {`${GLYPHS.steer} earlier turns · ctrl+home to read them`}
          </text>
        </Show>
        <For each={turns.keys()}>
          {(key) => <TurnView turn={turns.item(key)} expanded={expanded()} />}
        </For>
      </Column>
    </scrollbox>
  );
}
