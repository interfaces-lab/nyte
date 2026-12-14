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
import { useWorkbenchViewState } from "./store.ts";
import { coversChat, updateFrame, useWorkbenchFrame } from "./workbench-frame.ts";
import { WorkbenchPanel } from "./workbench-panel.tsx";
import { WORKBENCH_CENTER_WIDTH_MIN } from "./width.ts";

const styles = create({
  stage: {
    display: "flex",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    containerType: "inline-size",
  },
  chat: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
  chatCovered: {
    flex: "0 0 0",
    width: 0,
    overflow: "clip",
    contentVisibility: "hidden",
  },
});

/**
 * The chat beside its folder's workbench, the old window stage that held the session panes and
 * the workbench. The workbench covers the chat, which stays mounted, while it is maximized or the
 * stage has no room for both. Without a folder there is no workbench, as in the old app's pathless
 * scope.
 */
export function WorkbenchStage({
  connection,
  folder,
  runs,
  mac,
  chatMinWidth = WORKBENCH_CENTER_WIDTH_MIN,
  children,
}: {
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly mac: boolean;
  /** The narrowest the chat gets beside the workbench, such as the minimum width of its panes. */
  readonly chatMinWidth?: number;
  readonly children: ReactNode;
}): ReactElement {
  const key = folder ?? "";
  const view = useWorkbenchViewState(key);
  const frame = useWorkbenchFrame(key);
  const covered = folder !== undefined && coversChat(view, frame);

  const observeStage = (stage: HTMLElement | null): (() => void) | undefined => {
    if (stage === null || folder === undefined) return undefined;

    const update = (): void => {
      const width = Math.floor(stage.getBoundingClientRect().width);

      if (width !== 0) updateFrame(folder, { stage: width, chatMin: chatMinWidth });
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(stage);

    return () => observer.disconnect();
  };

  return (
    <div ref={observeStage} {...props(styles.stage)}>
      <div
        data-nyte-stage-chat=""
        inert={covered || undefined}
        aria-hidden={covered || undefined}
        {...props(styles.chat, covered && styles.chatCovered)}
      >
        {children}
      </div>
      {folder !== undefined && (
        <>
          <WorkbenchToggleKey folder={folder} mac={mac} />
          <WorkbenchPanel
            key={folder}
            connection={connection}
            folder={folder}
            runs={runs}
            stageWidth={frame.stage}
            covering={covered}
          />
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
