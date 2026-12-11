import type { StoreDelivery } from "@nyte-ai/sdk/server";
import { modifierKeyLabel } from "../lib/format.ts";

export type RunningMessagePreference = StoreDelivery;

export type RecallDirection = "older" | "newer";

export type EnterKeyState = Pick<
  KeyboardEvent,
  "key" | "keyCode" | "shiftKey" | "metaKey" | "ctrlKey" | "isComposing"
>;

export type SubmitAction = "submit" | "submit-alternate";

export interface KeySituation {
  readonly from: "editor" | "form";
  readonly disabled: boolean;
  readonly submitting: boolean;
  readonly editing: boolean;
  readonly empty: boolean;
  readonly steerQueued: boolean;
  readonly trayOpen: boolean;
  readonly menuOpen: boolean;
  readonly canStop: boolean;
  readonly canRecall: boolean;
  readonly canCycleMode: boolean;
}

export type KeyState = EnterKeyState & Pick<KeyboardEvent, "altKey" | "repeat" | "defaultPrevented">;

export type KeyAction =
  | { readonly kind: "pass" }
  | { readonly kind: "submit"; readonly action: SubmitAction }
  | { readonly kind: "steer-queued" }
  | { readonly kind: "recall"; readonly direction: RecallDirection }
  | { readonly kind: "cancel-edit" }
  | { readonly kind: "swallow" }
  | { readonly kind: "dismiss-tray" }
  | { readonly kind: "cycle-mode" }
  | { readonly kind: "stop" };

const PASS: KeyAction = { kind: "pass" };

export const IME_KEY_CODE = 229;

export function composerKey(situation: KeySituation, key: KeyState): KeyAction {
  if (situation.from === "form") {
    return key.key !== "Escape" ||
      key.defaultPrevented ||
      situation.disabled ||
      situation.submitting ||
      situation.menuOpen ||
      !situation.editing
      ? PASS
      : { kind: "cancel-edit" };
  }
  const recall = recallDirection(key);

  if (recall !== undefined) {
    return situation.canRecall ? { kind: "recall", direction: recall } : PASS;
  }
  const enter = composerEnterAction(key);

  if (enter === "submit" || enter === "submit-alternate") {
    if (key.repeat) return { kind: "swallow" };

    return enter === "submit" &&
      situation.empty &&
      situation.steerQueued &&
      !situation.disabled &&
      !situation.submitting &&
      !situation.editing
      ? { kind: "steer-queued" }
      : { kind: "submit", action: enter };
  }

  if (
    key.key === "Tab" &&
    key.shiftKey &&
    !key.ctrlKey &&
    !key.metaKey &&
    !key.altKey &&
    situation.canCycleMode &&
    !situation.menuOpen
  ) {
    return key.repeat ? { kind: "swallow" } : { kind: "cycle-mode" };
  }

  if (key.key !== "Escape" || situation.menuOpen || situation.disabled) return PASS;

  if (situation.editing) {
    return situation.submitting ? { kind: "swallow" } : { kind: "cancel-edit" };
  }

  if (situation.trayOpen) return { kind: "dismiss-tray" };

  return situation.canStop ? { kind: "stop" } : PASS;
}

export function draftEmpty(text: string, attachments: number): boolean {
  return text.trim() === "" && attachments === 0;
}

export type ComposerEnterAction = SubmitAction | "newline" | "none";

export function composerEnterAction(event: EnterKeyState): ComposerEnterAction {
  if (event.key !== "Enter" || event.isComposing || event.keyCode === IME_KEY_CODE) return "none";

  if (event.shiftKey) return "newline";

  if (event.metaKey || event.ctrlKey) return "submit-alternate";

  return "submit";
}

function recallDirection(event: KeyState): RecallDirection | undefined {
  if (!event.ctrlKey || !event.altKey || event.metaKey || event.shiftKey) return undefined;

  if (event.key === "ArrowUp") return "older";

  return event.key === "ArrowDown" ? "newer" : undefined;
}

export type ComposerSituation =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; readonly preference: RunningMessagePreference }
  | { readonly kind: "answering" }
  | { readonly kind: "editing-queued"; readonly delivery: StoreDelivery }
  | { readonly kind: "editing-message" };

export interface EnterBehavior {
  readonly delivery: StoreDelivery;
  readonly label: string;
  readonly title: string;
  readonly placeholder?: string;
}

export function enterBehavior(situation: ComposerSituation, mac: boolean): EnterBehavior {
  const modifier = modifierKeyLabel(mac);
  const send = { delivery: "steer", label: "Send message" } as const;

  switch (situation.kind) {
    case "idle":
      return { ...send, title: "Send Message (Enter)" };
    case "running":
      return situation.preference === "queue"
        ? {
            ...send,
            delivery: "queue",
            title: `Queue (Enter) · Steer (${modifier}Enter)`,
            placeholder: "Queue for next turn",
          }
        : {
            ...send,
            title: `Steer (Enter) · Queue (${modifier}Enter)`,
            placeholder: "Steer without stopping",
          };
    case "answering":
      return {
        ...send,
        label: "Send answer",
        title: "Send answer (Enter)",
        placeholder: "Answer in your own words",
      };
    case "editing-queued":
      return {
        ...send,
        delivery: situation.delivery,
        title:
          situation.delivery === "steer"
            ? `Update (Enter) · Queue Instead (${modifier}Enter)`
            : `Update (Enter) · Steer Instead (${modifier}Enter)`,
      };
    case "editing-message":
      return { ...send, title: "Send Edited Message (Enter)" };
    default: {
      const _exhaustive: never = situation;

      return _exhaustive;
    }
  }
}

export function submissionDelivery(action: SubmitAction, primary: StoreDelivery): StoreDelivery {
  return action === "submit" ? primary : primary === "steer" ? "queue" : "steer";
}

export type ComposerKeyIntent = "send" | "stop" | "ignore";

export interface ComposerKeyLike {
  readonly key: string;
  readonly shiftKey: boolean;
  readonly isComposing: boolean;
}

export function composerKeyIntent(event: ComposerKeyLike, running: boolean): ComposerKeyIntent {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) return "send";

  if (event.key === "Escape" && running) return "stop";

  return "ignore";
}
