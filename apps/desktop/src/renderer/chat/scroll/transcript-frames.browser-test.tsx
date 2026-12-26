import type { ChatsRunView, ChatsTurn, IdChat } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { chatDockStyles } from "../../screens/chat-dock.stylex.ts";
import "../../theme/tokens.stylex.ts";
import { ChatTranscript } from "../transcript.tsx";
import type { TranscriptHandle } from "../transcript.tsx";
import type { MessageEditing } from "../user-message.tsx";
import { ScrollToBottom } from "./scroll-to-bottom.tsx";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
  }
}

const styles = create({
  stage: {
    position: "relative",
    display: "flex",
    flexDirection: "column",
    width: 900,
    height: 600,
  },
  tray: { height: 60, overflowY: "auto" },
  trayList: { height: 200 },
  composer: { height: 80 },
});

const ANSWER = Array.from(
  { length: 12 },
  (_, line) =>
    `Paragraph ${String(line + 1)} of the reply, long enough to fill a line of the column.`,
).join("\n\n");

function turns(count: number, unanswered: boolean): readonly ChatsTurn[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `turn_${String(index)}`,
    run: `run_${String(index)}`,
    created_at: "2026-12-11T16:58:00.000Z",
    sequence: String(index * 10),
    text: `Question ${String(index)}`,
    work: { steps: 1 },
    steps: [],
    ...(unanswered && index === count - 1
      ? {}
      : {
          answer: {
            id: `answer_${String(index)}`,
            created_at: "2026-12-11T16:58:01.000Z",
            sequence: String(index * 10 + 5),
            text: ANSWER,
          },
        }),
  }));
}

const EDITING: MessageEditing = {
  branchModel: { catalog: undefined, model: undefined, thinkingLevel: undefined },
  sources: {
    suggestionCatalog: { status: "loading" },
    mentionFiles: { status: "loading" },
    folder: undefined,
  },
  onStarModel: () => undefined,
  picksModel: true,
  upload: () => Promise.reject(new Error("The fixture takes no files")),
  onEdit: () => Promise.resolve(),
  onMove: () => undefined,
  moveWaits: undefined,
};

interface Shown {
  readonly count: number;
  readonly tray?: boolean;
  readonly chat?: IdChat;
  readonly unanswered?: boolean;
}

function Chat({ count, tray = false, chat, unanswered = false }: Shown): ReactElement {
  const [dock, setDock] = useState<HTMLDivElement | null>(null);
  const [composer, setComposer] = useState<HTMLDivElement | null>(null);
  const handle = useRef<TranscriptHandle>(null);
  const shown = turns(count, unanswered);
  const runs: readonly ChatsRunView[] = shown.map((turn) => ({
    id: turn.run,
    status: "completed",
    created_at: "2026-12-11T16:58:00.000Z",
    ended_at: "2026-12-11T16:58:01.000Z",
  }));

  return (
    <TooltipProvider>
      <div data-stage {...props(styles.stage)}>
        <ChatTranscript
          ref={handle}
          turns={shown}
          runs={runs}
          work={new Map(shown.map((turn) => [turn.id, { status: "ready", data: { steps: [] } }]))}
          scope={
            chat === undefined
              ? undefined
              : { chatId: chat, readEntry: () => Promise.reject(new Error("Nothing is clipped")) }
          }
          messageEditing={unanswered ? EDITING : undefined}
          dock={
            dock === null || composer === null
              ? undefined
              : { element: dock, composer, paging: true }
          }
        />
        <div ref={setDock} {...props(chatDockStyles.dock)}>
          {tray && (
            <section data-slot="tray" {...props(styles.tray)}>
              <div {...props(styles.trayList)}>Queued</div>
            </section>
          )}
          <div ref={setComposer} {...props(chatDockStyles.composerGroup)}>
            <ScrollToBottom onClick={() => handle.current?.follow()} />
            <form data-composer-frame="follow-up">
              <textarea aria-label="Message" {...props(styles.composer)} />
            </form>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}

const painted = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => setTimeout(resolve, 0));
  });

const SHIFT = 8;

const KEYS = {
  PageUp: { key: "PageUp", code: "PageUp", keyCode: 33 },
  PageDown: { key: "PageDown", code: "PageDown", keyCode: 34 },
  line: { key: "Enter", code: "Enter", keyCode: 13, text: "\r", modifiers: SHIFT },
  letter: { key: "a", code: "KeyA", keyCode: 65, text: "a" },
};

const press = (key: keyof typeof KEYS): Promise<void> =>
  new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify(KEYS[key]));
  });

function find(root: ParentNode, selector: string): HTMLElement {
  const element = root.querySelector<HTMLElement>(selector);

  if (element === null) throw new Error(`Nothing matches ${selector}`);

  return element;
}

export async function run(): Promise<string> {
  applyDisplayMode("light");
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const show = (count: number, tray: boolean): void =>
    flushSync(() => root.render(<Chat count={count} tray={tray} />));
  const mounted = async (count: number): Promise<void> => {
    while (host.querySelectorAll("[data-turn-id]").length < count) await painted();
  };
  const open = async (mount: string, shown: Shown): Promise<void> => {
    flushSync(() => root.render(<Chat key={mount} {...shown} />));
    await mounted(shown.count);
    await painted();
    await painted();
  };
  const top = (element: Element): number => Math.round(element.getBoundingClientRect().top);
  const bottom = (element: Element): number => Math.round(element.getBoundingClientRect().bottom);

  try {
    show(6, true);
    await mounted(6);
    await painted();
    await painted();

    const stage = find(host, "[data-stage]");
    const viewport = find(host, '[role="region"]');
    const column = find(viewport, ":scope > div");
    const composer = find(host, "form").parentElement ?? stage;
    const area = find(host, "textarea");
    const dock = composer.parentElement ?? stage;
    const tray = find(host, "[data-slot='tray']");
    const slot = find(host, "[data-slot='scroll-to-bottom']");
    const fromEnd = (): number =>
      Math.trunc(viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop);

    const opened = {
      composerHeight: composer.getBoundingClientRect().height,
      endPadding: getComputedStyle(column).paddingBottom,
      mask: getComputedStyle(viewport).maskImage,
      viewportToStageBottom: bottom(stage) - bottom(viewport),
      fromEnd: fromEnd(),
      trayAboveComposer: top(composer) - bottom(tray),
      button: slot.dataset.scrollShown,
    };

    const before = viewport.scrollTop;
    area.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
    await painted();
    const wheeled = viewport.scrollTop - before;
    tray.dispatchEvent(new WheelEvent("wheel", { deltaY: -100, bubbles: true }));
    await painted();
    const wheeledInTray = viewport.scrollTop - before - wheeled;

    const reading = {
      button: slot.dataset.scrollShown,
      buttonAboveComposer: top(composer) - bottom(slot),
      buttonBelowTray: top(slot) - bottom(tray),
      buttonOffCentre: Math.round(
        slot.getBoundingClientRect().left +
          slot.getBoundingClientRect().width / 2 -
          (composer.getBoundingClientRect().left + composer.getBoundingClientRect().width / 2),
      ),
      endPadding: getComputedStyle(column).paddingBottom,
    };

    show(7, true);
    await painted();
    const heldWhileReading = viewport.scrollTop - before - wheeled;

    area.focus({ preventScroll: true });
    const beforePage = viewport.scrollTop;
    await press("PageUp");
    await painted();
    const pagedUp = viewport.scrollTop - beforePage;
    await press("PageDown");
    await painted();
    const pagedBack = viewport.scrollTop - beforePage;

    await press("PageUp");
    find(slot, "button").click();
    show(8, true);
    await painted();
    const followed = { fromEnd: fromEnd(), button: slot.dataset.scrollShown };

    area.style.height = "160px";
    await painted();
    const grown = {
      fromEnd: fromEnd(),
      endPaddingOverComposer:
        Number.parseFloat(getComputedStyle(column).paddingBottom) -
        composer.getBoundingClientRect().height,
    };

    show(8, false);
    area.dispatchEvent(new WheelEvent("wheel", { deltaY: -300, bubbles: true }));
    await painted();
    const alone = {
      button: slot.dataset.scrollShown,
      composerBelowDockTop: top(composer) - top(dock),
    };

    await open("a", { chat: "chat_a", count: 6 });
    const selected = find(host, '[data-turn-id="turn_5"] [data-row-key^="response:"]');
    const selectedAt = top(selected);
    document.getSelection()?.selectAllChildren(find(selected, "p"));
    await painted();
    await open("a", { chat: "chat_a", count: 7 });
    const selectionHeld = top(selected) - selectedAt;

    document.getSelection()?.removeAllRanges();
    find(host, "textarea").dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
    await painted();
    const leftAt = top(find(host, '[data-turn-id="turn_4"] [data-row-key^="response:"]'));
    await open("b", { chat: "chat_b", count: 6 });
    const other = find(host, '[role="region"]');
    const otherFromEnd = Math.trunc(other.scrollHeight - other.clientHeight - other.scrollTop);
    await open("a again", { chat: "chat_a", count: 7 });
    const returnedTo =
      top(find(host, '[data-turn-id="turn_4"] [data-row-key^="response:"]')) - leftAt;

    await open("c", { chat: "chat_c", count: 3, unanswered: true });
    const prompt = find(host, '[data-row-key="prompt:turn_2"]');
    find(prompt, "button").click();
    await painted();
    const editing = prompt.contains(document.activeElement);

    for (let line = 0; line < 6; line += 1) {
      await press("letter");
      await press("line");
    }
    await painted();
    const editAboveComposer =
      top(find(host, "[data-stage] > div > div > form")) - bottom(find(prompt, "form"));

    return JSON.stringify({
      selectionHeld,
      otherFromEnd,
      returnedTo,
      editing,
      editAboveComposer,
      opened,
      wheeled,
      wheeledInTray,
      reading,
      heldWhileReading,
      pagedUp,
      pagedBack,
      followed,
      grown,
      alone,
    });
  } finally {
    root.unmount();
    host.remove();
  }
}
