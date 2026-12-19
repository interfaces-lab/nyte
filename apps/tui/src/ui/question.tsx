import type { JSX } from "@opentui/solid";
import { For, Show } from "solid-js";
import { useApp } from "../app/context.tsx";
import type { QuestionModel } from "../model/screen.ts";
import { ChoiceRow, Panel } from "./dialogs/panel.tsx";

/** The panel for a question the agent asked. It counts the steps when the question has several. */
export function QuestionPanel(props: { readonly model: QuestionModel }): JSX.Element {
  const { theme } = useApp();
  const title = (): string =>
    props.model.total > 1
      ? `${props.model.title} (${String(props.model.step + 1)}/${String(props.model.total)})`
      : props.model.title;

  return (
    <Panel
      id="question"
      title={title()}
      hints={
        props.model.options.length === 0
          ? "enter answer · esc later"
          : "enter answer · ↑↓ move · esc later"
      }
    >
      <text fg={theme().foreground} wrapMode="word" flexShrink={0}>
        {props.model.prompt}
      </text>
      <Show
        when={props.model.options.length > 0}
        fallback={
          <text fg={theme().dim} wrapMode="none" selectable={false} flexShrink={0}>
            Type the answer in the box above.
          </text>
        }
      >
        <box flexDirection="column" flexShrink={0}>
          <For each={props.model.options}>
            {(option, index) => (
              <ChoiceRow
                label={
                  option.description === undefined || option.description === ""
                    ? option.label
                    : `${option.label} · ${option.description}`
                }
                selected={index() === props.model.selected}
              />
            )}
          </For>
        </box>
      </Show>
    </Panel>
  );
}
