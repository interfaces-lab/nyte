import type { JSX } from "@opentui/solid";
import { Show } from "solid-js";
import type { Accessor } from "solid-js";
import { useApp } from "../../app/context.tsx";
import type { ScreenModel } from "../../model/screen.ts";
import type { Notice } from "../../model/state.ts";

/** The lines under the composer: the connection when it isn't simply open, and the latest notice. */
export function NoticeLine(): JSX.Element {
  const app = useApp();
  const theme = () => app.theme();

  return (
    <box id="notice" flexDirection="column" flexShrink={0} marginLeft={3} marginRight={2}>
      <Show when={app.screen().connection}>
        {(connection: Accessor<NonNullable<ScreenModel["connection"]>>) => (
          <text id="connection" fg={theme()[connection().tone]} wrapMode="none">
            {connection().text}
          </text>
        )}
      </Show>
      <Show when={app.screen().notice}>
        {(notice: Accessor<Notice>) => (
          <text id="notice-text" fg={theme()[notice().tone]} wrapMode="none">
            {notice().text}
          </text>
        )}
      </Show>
    </box>
  );
}
