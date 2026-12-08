import type { JSX } from "@opentui/solid";
import { For, Show } from "solid-js";
import { useApp } from "../app/context.tsx";
import type { ScreenModel } from "../model/screen.ts";
import { ChoiceRow, Panel } from "./dialogs/panel.tsx";

/** The question a run is waiting on: its text and its options, or the composer for the answer. */
export function QuestionPanel(props: {
  readonly model: NonNullable<ScreenModel["question"]>;
}): JSX.Element {
  const { theme } = useApp();
  const options = (): readonly { readonly id: string; readonly label: string }[] =>
    props.model.question.options ?? [];

  return (
    <Panel
      id="question"
      title="Question"
      hints={
        options().length === 0 ? "enter answer · esc later" : "enter answer · ↑↓ move · esc later"
      }
    >
      <text fg={theme().foreground} wrapMode="word" flexShrink={0}>
        {props.model.question.text}
      </text>
      <Show
        when={options().length > 0}
        fallback={
          <text fg={theme().dim} wrapMode="none" selectable={false} flexShrink={0}>
            Type the answer in the box above.
          </text>
        }
      >
        <box flexDirection="column" flexShrink={0}>
          <For each={options()}>
            {(option, index) => (
              <ChoiceRow label={option.label} selected={index() === props.model.selected} />
            )}
          </For>
        </box>
      </Show>
    </Panel>
  );
}
