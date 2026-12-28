import { create, props } from "@stylexjs/stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { createContext, use, useEffectEvent, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRunView, IdChat } from "@nyte-ai/sdk/server";
import { CARD_GAP } from "../chrome/pane-chrome.tsx";
import { usePersisted } from "../lib/persisted.ts";
import { preferences } from "../theme/appearance-store.ts";
import { toggleWorkbench, togglesWorkbench } from "./commands.ts";
import { useWorkbenchViewState } from "./store.ts";
import { pressTabKey } from "./tab-views.ts";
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

export function WorkbenchStage({
  connection,
  folder,
  chat,
  runs,
  mac,
  chatMinWidth = WORKBENCH_CENTER_WIDTH_MIN,
  card = false,
  children,
}: {
  readonly connection: Connection;
  readonly folder: string | undefined;
  readonly chat?: IdChat;
  readonly runs: readonly ChatsRunView[] | undefined;
  readonly mac: boolean;
  readonly chatMinWidth?: number;
  readonly card?: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const key = folder ?? "";
  const view = useWorkbenchViewState(key);
  const frame = useWorkbenchFrame(key);
  const covered = folder !== undefined && coversChat(view, frame);
  const gap = CARD_GAP[usePersisted(preferences.paneStyle)];

  const closedRail: ClosedRail | undefined =
    card && folder !== undefined && !view.expanded
      ? { connection, folder, chat, narrow: narrowStage(frame) }
      : undefined;

  const observeStage = (stage: HTMLElement | null): (() => void) | undefined => {
    if (stage === null || folder === undefined) return undefined;

    const update = (): void => {
      const width = Math.floor(stage.getBoundingClientRect().width);

      if (width !== 0) {
        updateFrame(folder, { stage: width, chatMin: chatMinWidth + (card ? gap : 0) });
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
            chat={chat}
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

  const pressTab = useEffectEvent((event: KeyboardEvent) => {
    if (!pressTabKey(folder, event)) return;
    event.preventDefault();
    event.stopPropagation();
  });

  useMountEffect(() => {
    const listener = (event: KeyboardEvent): void => toggle(event);
    const tabListener = (event: KeyboardEvent): void => pressTab(event);
    window.addEventListener("keydown", listener);
    window.addEventListener("keydown", tabListener, true);

    return () => {
      window.removeEventListener("keydown", listener);
      window.removeEventListener("keydown", tabListener, true);
    };
  });

  return null;
}
