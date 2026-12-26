import type { ModelsView, StoreDelivery as Delivery, StoreModel } from "@nyte-ai/sdk/server";
import { findModel } from "@nyte-ai/sdk/view";

type RunningMessagePreference = Delivery;

type RecallDirection = "older" | "newer";

type EnterKeyState = Pick<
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
  readonly answering: boolean;
  readonly menuOpen: boolean;
  readonly canStop: boolean;
  readonly canRecall: boolean;
  readonly recalling: boolean;
  readonly canCycleMode: boolean;
}

type KeyState = EnterKeyState & Pick<KeyboardEvent, "altKey" | "repeat" | "defaultPrevented">;

export type KeyAction =
  | { readonly kind: "pass" }
  | { readonly kind: "submit"; readonly action: SubmitAction }
  | { readonly kind: "steer-queued" }
  | { readonly kind: "recall"; readonly direction: RecallDirection }
  | { readonly kind: "cancel-edit" }
  | { readonly kind: "swallow" }
  | { readonly kind: "stop-answering" }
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

  if (
    situation.canRecall &&
    !situation.menuOpen &&
    !(key.ctrlKey || key.altKey || key.metaKey || key.shiftKey) &&
    ((key.key === "ArrowUp" && (situation.empty || situation.recalling)) ||
      (key.key === "ArrowDown" && situation.recalling))
  ) {
    return { kind: "recall", direction: key.key === "ArrowUp" ? "older" : "newer" };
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

  if (key.repeat) return { kind: "swallow" };

  if (situation.answering) return { kind: "stop-answering" };

  return situation.canStop ? { kind: "stop" } : PASS;
}

export function draftEmpty(text: string, attachments: number): boolean {
  return text.trim() === "" && attachments === 0;
}

type ComposerEnterAction = SubmitAction | "newline" | "none";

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

export function runningPreference(
  models: ModelsView | undefined,
  model: StoreModel | undefined,
): RunningMessagePreference {
  return findModel(models, model ?? models?.default.model)?.model.steer === false
    ? "queue"
    : "steer";
}

type ComposerSituation =
  | { readonly kind: "idle" }
  | { readonly kind: "running"; readonly preference: RunningMessagePreference }
  | { readonly kind: "answering" }
  | { readonly kind: "editing-queued"; readonly delivery: Delivery }
  | { readonly kind: "editing-message" };

interface EnterBehavior {
  readonly delivery: Delivery;
  readonly label: string;
  readonly title: string;
  readonly placeholder?: string;
}

export function enterBehavior(situation: ComposerSituation, mac: boolean): EnterBehavior {
  const modifier = mac ? "⌘" : "Ctrl+";
  const send = { delivery: "steer", label: "Send Message" } as const;

  switch (situation.kind) {
    case "idle":
      return { ...send, title: `${send.label} (Enter)` };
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
        label: "Send Answer",
        title: "Send Answer (Enter)",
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

export function submissionDelivery(action: SubmitAction, primary: Delivery): Delivery {
  return action === "submit" ? primary : primary === "steer" ? "queue" : "steer";
}
