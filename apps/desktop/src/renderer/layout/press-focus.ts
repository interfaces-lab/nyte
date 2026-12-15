/**
 * When a pane takes the layout's focus. A focus that follows the pointer waits for the press to
 * end: what follows the focus may move the layout, as a panel that shows the focused pane's folder
 * does, and a layout that moves under a held button sends the release, and so the click, somewhere
 * else. A focus with no press behind it, from the keyboard or a command, moves at once.
 */
export interface PressFocus {
  /** A pointer went down on a pane, which takes the focus when the press ends. */
  readonly press: (pointerId: number, pane: string) => void;
  /** A pane asks for the focus: at once, or when the press in progress ends. */
  readonly request: (pane: string) => void;
  /** Sends each focus to `focus` until the returned function runs, which drops a press in progress. */
  readonly connect: (focus: (pane: string) => void) => () => void;
}

interface Held {
  readonly pointerId: number;
  readonly listening: AbortController;
  pane: string;
}

const ENDS = ["pointermove", "pointerup", "pointercancel"] as const;

export function createPressFocus(): PressFocus {
  let focus: ((pane: string) => void) | undefined;
  let held: Held | undefined;

  const end = (): void => {
    const ended = held;

    if (ended === undefined) return;
    held = undefined;
    ended.listening.abort();
    focus?.(ended.pane);
  };

  const follow = (event: PointerEvent): void => {
    if (held === undefined || event.pointerId !== held.pointerId) return;

    if (event.type === "pointermove" && event.buttons !== 0) return;
    end();
  };

  return {
    press: (pointerId, pane) => {
      end();
      const listening = new AbortController();

      held = { pointerId, listening, pane };

      for (const type of ENDS) {
        window.addEventListener(type, follow, { capture: true, signal: listening.signal });
      }

      window.addEventListener("blur", end, { signal: listening.signal });
    },
    request: (pane) => {
      if (held === undefined) focus?.(pane);
      else held.pane = pane;
    },
    connect: (next) => {
      focus = next;

      return () => {
        held?.listening.abort();
        held = undefined;
        focus = undefined;
      };
    },
  };
}
