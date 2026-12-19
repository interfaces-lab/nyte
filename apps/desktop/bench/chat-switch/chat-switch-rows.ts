import type { Chat } from "./chat-switch-server.ts";
import { nativeFrame } from "./chat-switch-timing.ts";

const VIEWPORT = '[role="region"][aria-label="Messages"]';

const ROW = "[data-row-key]";

const COMPOSER = 'form[aria-label="Message"]';

/** A row by its key and its top, in px below the viewport's top edge. */
export interface RowPlace {
  readonly key: string;
  readonly offset: number;
}

/** Where the chat's rows sit in one frame, each top in px below the viewport's top edge. */
export interface RowsInFrame {
  /** How many of the chat's turns are on the page. */
  readonly turns: number;
  /** Whether every turn of the chat is on the page. */
  readonly allTurns: boolean;
  /** The top of the last turn's prompt, or null when it isn't on the page. */
  readonly lastPromptTop: number | null;
  /** The top of the last turn's last response row, or null when it isn't on the page. */
  readonly lastAnswerTop: number | null;
  /** The top of the first row in the transcript. */
  readonly firstRowTop: number | null;
  /** The top of the row the reader was following, or null when there is none. */
  readonly followTop: number | null;
}

const ids = (chat: Chat): readonly string[] => chat.snapshot.turns.map((turn) => turn.id);

function findViewport(stage: ParentNode): HTMLElement | null {
  return stage.querySelector<HTMLElement>(VIEWPORT);
}

function topIn(viewport: Element, element: Element | null | undefined): number | null {
  return element === null || element === undefined
    ? null
    : element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
}

/** The IDs of the chat's turn sections in the order the transcript shows them. */
export function turnOrder(stage: ParentNode, chat: Chat): readonly string[] {
  const own = new Set(ids(chat));

  return [...stage.querySelectorAll("[data-turn-id]")]
    .map((section) => section.getAttribute("data-turn-id") ?? "")
    .filter((id) => own.has(id));
}

/**
 * Reads where `chat`'s rows sit in the current frame. `follow` is the key of a row the reader was
 * looking at, whose top fills in `followTop`.
 */
export function rowsInFrame(
  stage: ParentNode,
  chat: Chat,
  follow: string | undefined,
): RowsInFrame {
  const viewport = findViewport(stage);
  const turns = turnOrder(stage, chat).length;
  const last = ids(chat).at(-1) ?? "";

  if (viewport === null) {
    return {
      turns,
      allTurns: turns === ids(chat).length,
      lastPromptTop: null,
      lastAnswerTop: null,
      firstRowTop: null,
      followTop: null,
    };
  }

  return {
    turns,
    allTurns: turns === ids(chat).length,
    lastPromptTop: topIn(viewport, viewport.querySelector(`[data-row-key="prompt:${last}"]`)),
    lastAnswerTop: topIn(
      viewport,
      [...viewport.querySelectorAll(`[data-turn-id="${last}"] [data-row-key^="response:"]`)].at(-1),
    ),
    firstRowTop: topIn(viewport, viewport.querySelector(ROW)),
    followTop:
      follow === undefined
        ? null
        : topIn(viewport, viewport.querySelector(`[data-row-key="${CSS.escape(follow)}"]`)),
  };
}

/** The top row on screen, as the scroll hook picks it when the chat is left: not sticky, not the earlier marker. */
export function topRow(stage: ParentNode): RowPlace | undefined {
  const viewport = findViewport(stage);

  if (viewport === null) return undefined;
  const edge = viewport.getBoundingClientRect().top;

  for (const row of viewport.querySelectorAll(ROW)) {
    const box = row.getBoundingClientRect();
    const key = row.getAttribute("data-row-key");

    if (
      box.bottom > edge + 1 &&
      key !== null &&
      key !== "earlier" &&
      getComputedStyle(row).position !== "sticky"
    ) {
      return { key, offset: box.top - edge };
    }
  }

  return undefined;
}

const painted = (): Promise<void> =>
  new Promise((resolve) => {
    nativeFrame(() => nativeFrame(() => resolve()));
  });

/** What leaving a chat while reading did: how far up it scrolled, and the row the reader saw at the top. */
export interface LeftReading {
  readonly fromEnd: number;
  readonly row: RowPlace | undefined;
}

/**
 * Scrolls the transcript up to its middle as a reader does, with the wheel over the composer, which
 * the dock turns into a scroll of the transcript, and answers the row at the top once painted.
 */
export async function scrollToMiddle(stage: ParentNode): Promise<LeftReading> {
  const viewport = findViewport(stage);
  const composer = stage.querySelector(COMPOSER);

  if (viewport === null || composer === null) {
    throw new Error("No transcript or composer to scroll");
  }
  const middle = (viewport.scrollHeight - viewport.clientHeight) / 2;

  composer.dispatchEvent(
    new WheelEvent("wheel", { deltaY: middle - viewport.scrollTop, bubbles: true }),
  );
  await painted();
  await painted();

  return {
    fromEnd: viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop,
    row: topRow(stage),
  };
}
