import { create, props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useEffectEvent } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView } from "@nyte-ai/sdk/server";
import {
  launch,
  terminalChord,
  toggleTerminal,
  toggleWorkbench,
  togglesWorkbench,
} from "./commands.ts";
import { WorkbenchPanel } from "./workbench-panel.tsx";

const styles = create({
  stage: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    containerType: "inline-size",
  },
});

/**
 * A chat beside its folder's workbench, the old window stage that held the session panes and the
 * workbench. Without a folder there is no workbench, as in the old app's pathless scope.
 */
export function WorkbenchStage({
  connection,
  folder,
  runs,
  mac,
  children,
}: {
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly mac: boolean;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <div {...props(styles.stage)}>
      {children}
      {folder !== undefined && (
        <>
          <WorkbenchToggleKey folder={folder} mac={mac} />
          <WorkbenchPanel key={folder} connection={connection} folder={folder} runs={runs} />
        </>
      )}
    </div>
  );
}

function WorkbenchToggleKey({
  folder,
  mac,
}: {
  readonly folder: string;
  readonly mac: boolean;
}): null {
  const toggle = useEffectEvent((event: KeyboardEvent) => {
    if (!togglesWorkbench(event, mac)) return;
    event.preventDefault();
    toggleWorkbench(folder);
  });

  const terminal = useEffectEvent((event: KeyboardEvent) => {
    const chord = terminalChord(event);

    if (chord === undefined) return;
    event.preventDefault();
    event.stopPropagation();

    if (chord === "new") launch(folder, "terminal");
    else toggleTerminal(folder);
  });

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => toggle(event);
    const terminalListener = (event: KeyboardEvent): void => terminal(event);
    window.addEventListener("keydown", listener);
    window.addEventListener("keydown", terminalListener, true);

    return () => {
      window.removeEventListener("keydown", listener);
      window.removeEventListener("keydown", terminalListener, true);
    };
  });

  return null;
}
