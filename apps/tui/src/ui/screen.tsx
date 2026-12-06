import type { JSX } from "@opentui/solid";
import { Show } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../app/context.tsx";
import type { DialogModel } from "../model/screen.ts";
import type { Notice } from "../model/state.ts";
import { Composer } from "./composer.tsx";
import { DialogPanel } from "./dialog.tsx";
import { Transcript } from "./transcript.tsx";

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
      <Transcript />
      <Show when={screen().dialog}>
        {(model: Accessor<DialogModel>) => <DialogPanel model={model()} />}
      </Show>
      <box flexDirection="column" flexShrink={0} visible={screen().dialog === null}>
        <Composer />
      </box>
      <Show when={screen().notice}>
        {(notice: Accessor<Notice>) => (
          <box paddingLeft={2} paddingRight={2} flexShrink={0}>
            <text fg={theme()[notice().tone]}>{notice().text}</text>
          </box>
        )}
      </Show>
      <box
        flexDirection="row"
        flexShrink={0}
        paddingLeft={2}
        paddingRight={2}
        justifyContent="space-between"
      >
        <text fg={theme().dim} wrapMode="none" selectable={false}>
          {screen().footer.left}
        </text>
        <text fg={theme()[screen().footer.rightTone]} wrapMode="none" selectable={false}>
          {screen().footer.right}
        </text>
      </box>
      <Show when={screen().dialog === null}>
        <box paddingLeft={2} paddingRight={2} flexShrink={0}>
          <text fg={theme().muted} wrapMode="none" selectable={false}>
            {screen().hints}
          </text>
        </box>
      </Show>
    </box>
  );
}
