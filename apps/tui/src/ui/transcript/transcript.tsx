import type { ScrollBoxRenderable } from "@opentui/core";
import type { JSX } from "@opentui/solid";
import { createComputed, createMemo, For, onCleanup, onMount, Show } from "solid-js";
import { createStore, reconcile } from "solid-js/store";
import { useApp } from "../../app/context.tsx";
import { GLYPHS } from "../../lib/constants.ts";
import type { TranscriptModel } from "../../model/transcript.ts";
import { Column } from "./block.tsx";
import { TurnView } from "./turn.tsx";

/**
 * The chat's scrolling list of turns. It updates turns in place by key, so a turn that streams
 * redraws without remounting the turns around it.
 */
export function Transcript(): JSX.Element {
  const app = useApp();
  const { theme, screen } = app;
  let box: ScrollBoxRenderable | undefined;
  const expanded = createMemo(() => screen().expanded);
  const derived = createMemo(() => screen().transcript);
  const [transcript, setTranscript] = createStore<TranscriptModel>({ turns: [], earlier: false });

  createComputed(() => {
    setTranscript(reconcile(derived(), { key: "key", merge: true }));
  });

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
        <Show when={transcript.earlier}>
          <text fg={theme().dim} selectable={false} wrapMode="none">
            {`${GLYPHS.steer} earlier turns · ctrl+home to read them`}
          </text>
        </Show>
        <For each={transcript.turns}>
          {(turn) => <TurnView turn={turn} expanded={expanded()} />}
        </For>
      </Column>
    </scrollbox>
  );
}
