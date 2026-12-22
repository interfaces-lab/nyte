import type { EventEmitter } from "node:events";
import type { WebContents } from "electron";
import { agentWorks, countHolders } from "./browser-surface.ts";
import type { Surface } from "./browser-surface.ts";

const HOLD_MS = 60_000;

interface DialogInfo {
  readonly dialogType: string;
  readonly messageText: string;
}

type Answer = (accept: boolean, text: string) => void;

/** An alert or confirm that a page opened and waits on, kept for the agent to answer. */
export interface HeldDialog {
  readonly kind: string;
  readonly message: string;
  answer(accept: boolean): void;
}

/** The dialog an agent has to answer before its page goes on. */
export class PageDialogs {
  held: HeldDialog | undefined;
  private opening = Promise.withResolvers<HeldDialog>();

  /** Resolves with the dialog the page has open, or the next one it opens. */
  get opened(): Promise<HeldDialog> {
    return this.opening.promise;
  }

  hold(info: DialogInfo, answer: Answer, unanswered: () => void): void {
    const settle = (act: () => void): void => {
      if (this.held !== dialog) return;
      clearTimeout(timer);
      this.held = undefined;
      this.opening = Promise.withResolvers();
      act();
    };
    const timer = setTimeout(() => settle(unanswered), HOLD_MS);
    const dialog: HeldDialog = {
      kind: info.dialogType,
      message: info.messageText,
      answer: (accept) => settle(() => answer(accept, "")),
    };

    this.held = dialog;
    this.opening.resolve(dialog);
  }
}

/**
 * Keeps the dialogs an agent's steps open for the agent, instead of a message box over the
 * person's window. The person still gets the message box on a page they are using, and for a
 * dialog on a page they can see that the agent leaves unanswered for a minute.
 */
export function wireDialogs(surface: Surface, contents: WebContents): void {
  // WARNING: `-run-dialog` is Electron's internal event; check it on every Electron upgrade. Without it, dialogs stay Electron's own.
  const events: EventEmitter = contents;
  const native = events.listeners("-run-dialog");

  events.removeAllListeners("-run-dialog");
  events.on("-run-dialog", (info: DialogInfo, answer: Answer) => {
    const show = (): void => {
      for (const listener of native) listener.call(contents, info, answer);
    };

    if (agentWorks(surface) || (countHolders(surface, "session") > 0 && !surface.visible)) {
      surface.dialogs.hold(info, answer, () => (surface.visible ? show() : answer(false, "")));
    } else {
      show();
    }
  });
  events.on("-cancel-dialogs", () => surface.dialogs.held?.answer(false));
}
