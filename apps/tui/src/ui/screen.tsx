import type { JSX } from "@opentui/solid";
import { Show } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../app/context.tsx";
import type { CompletionModel, DialogModel, ScreenModel } from "../model/screen.ts";
import { Hints } from "./chrome/hints.tsx";
import { NoticeLine } from "./chrome/notice.tsx";
import { Welcome } from "./chrome/welcome.tsx";
import { CompletionMenu } from "./composer/completion.tsx";
import { Composer } from "./composer/composer.tsx";
import { QueueRows } from "./composer/queue.tsx";
import { DialogPanel } from "./dialog.tsx";
import { QuestionPanel } from "./question.tsx";
import { Transcript } from "./transcript/transcript.tsx";

export function Screen(): JSX.Element {
  const { theme, screen } = useApp();

  return (
    <box
      id="app"
      width="100%"
      height="100%"
      flexDirection="column"
      backgroundColor={theme().backdrop}
    >
      <box id="conversation" flexGrow={1} flexBasis={0} minHeight={0}>
        <Transcript />
        <Show when={screen().welcome}>
          <Welcome opening={false} />
        </Show>
      </box>
      <box
        id="live"
        width="100%"
        flexShrink={0}
        flexDirection="column"
        backgroundColor={theme().backdrop}
      >
        <box flexDirection="column" flexShrink={0} visible={screen().dialog === null}>
          <QueueRows />
          <Composer />
        </box>
        <NoticeLine />
        <Show when={screen().dialog === null ? screen().completion : null}>
          {(model: Accessor<CompletionModel>) => <CompletionMenu model={model()} />}
        </Show>
        <Show when={screen().dialog === null ? screen().question : null}>
          {(model: Accessor<NonNullable<ScreenModel["question"]>>) => (
            <QuestionPanel model={model()} />
          )}
        </Show>
        <Show when={screen().dialog}>
          {(model: Accessor<DialogModel>) => <DialogPanel model={model()} />}
        </Show>
      </box>
      <Show
        when={screen().dialog === null && screen().question === null && screen().hints.length > 0}
      >
        <box marginLeft={1} marginRight={1}>
          <Hints hints={screen().hints} />
        </box>
      </Show>
    </box>
  );
}
