import { create, props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { createContext, use, useEffectEvent, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { CARD_GAP } from "../shell/pane-chrome.tsx";
import { SideChatHostContext } from "../side-chat/side-chats.ts";
import {
  launch,
  terminalChord,
  toggleTerminal,
  toggleWorkbench,
  togglesWorkbench,
} from "./commands.ts";
import { useWorkbenchViewState } from "./store.ts";
import { coversChat, narrowStage, updateFrame, useWorkbenchFrame } from "./workbench-frame.ts";
import { WorkbenchPanel } from "./workbench-panel.tsx";
import { WorkbenchRail } from "./workbench-rail.tsx";
import { RAIL_PANE_WIDTH_MIN, WORKBENCH_CENTER_WIDTH_MIN } from "./width.ts";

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
  seat: { display: "flex", flex: 1, minWidth: 0, minHeight: 0 },
});

interface ClosedRail {
  readonly connection: Connection;
  readonly folder: string;
  readonly chat: IdChat | undefined;
  readonly narrow: boolean;
}

const ClosedRailContext = createContext<ClosedRail | undefined>(undefined);

/**
 * A chat pane's body row inside a stage of cards: the chat, and at the card's end edge the closed
 * workbench's rail while the pane has it, which is while it has the focus. The stage hands the
 * rail over, so it shows the focused chat's folder and moves with the focus. In a pane too narrow
 * for the rail's rows beside its chat it is the icon rail.
 */
export function WorkbenchRailSeat({
  taken,
  children,
}: {
  readonly taken: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const rail = use(ClosedRailContext);
  const [tight, setTight] = useState(false);
  const seated = taken && rail !== undefined;

  const watchRoom = (seat: HTMLElement | null): (() => void) | undefined => {
    if (seat === null) return undefined;

    const update = (): void => {
      const width = seat.getBoundingClientRect().width;

      setTight(width > 0 && width < RAIL_PANE_WIDTH_MIN);
    };

    update();
    const observer = new ResizeObserver(update);
    observer.observe(seat);

    return () => observer.disconnect();
  };

  return (
    <div ref={seated ? watchRoom : undefined} {...props(styles.seat)}>
      {children}
      {seated && (
        <WorkbenchRail
          connection={rail.connection}
          folder={rail.folder}
          chat={rail.chat}
          narrow={rail.narrow || tight}
        />
      )}
    </div>
  );
}

/**
 * The chat beside its folder's workbench, the old window stage that held the session panes and
 * the workbench. The workbench covers the chat, which stays mounted, while it is maximized or the
 * stage has no room for both. Without a folder there is no workbench, as in the old app's pathless
 * scope. With `card` the stage sits straight on the window: the open workbench is a card beside
 * the chat's own cards, and the closed one's rail goes to the `WorkbenchRailSeat` of the chat pane
 * that has the focus. Otherwise the chat and the workbench share the card around the stage.
 */
export function WorkbenchStage({
  connection,
  folder,
  runs,
  mac,
  chatMinWidth = WORKBENCH_CENTER_WIDTH_MIN,
  card = false,
  children,
}: {
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly mac: boolean;
  /** The narrowest the chat gets beside the workbench, such as the minimum width of its panes. As cards, the gap that parts the two comes on top. */
  readonly chatMinWidth?: number;
  /** The chat draws its own cards on the window, so the workbench is a card beside them, or a rail inside one. */
  readonly card?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const key = folder ?? "";
  const view = useWorkbenchViewState(key);
  const frame = useWorkbenchFrame(key);
  const covered = folder !== undefined && coversChat(view, frame);
  const chat = use(SideChatHostContext)?.parent;

  const closedRail: ClosedRail | undefined =
    card && folder !== undefined && !view.expanded
      ? { connection, folder, chat, narrow: narrowStage(frame) }
      : undefined;

  const observeStage = (stage: HTMLElement | null): (() => void) | undefined => {
    if (stage === null || folder === undefined) return undefined;

    const update = (): void => {
      const width = Math.floor(stage.getBoundingClientRect().width);

      if (width !== 0) {
        updateFrame(folder, { stage: width, chatMin: chatMinWidth + (card ? CARD_GAP : 0) });
      }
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
        <ClosedRailContext value={closedRail}>{children}</ClosedRailContext>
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
            card={card}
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
