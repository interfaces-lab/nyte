import { IME_KEY_CODE } from "../composer/key-bindings.ts";

export interface QuestionKeySituation {
  readonly from: "choice" | "typed" | "other";
  readonly blocked: boolean;
  readonly multiple: boolean;
  readonly picked: boolean;
}

type QuestionKeyState = Pick<
  KeyboardEvent,
  "key" | "keyCode" | "shiftKey" | "metaKey" | "ctrlKey" | "altKey" | "repeat" | "isComposing"
>;

export type QuestionKeyAction =
  | { readonly kind: "pass" }
  | { readonly kind: "swallow" }
  | { readonly kind: "move"; readonly step: 1 | -1 }
  | { readonly kind: "pick" }
  | { readonly kind: "advance" }
  | { readonly kind: "send-answered" }
  | { readonly kind: "dismiss" };

const PASS: QuestionKeyAction = { kind: "pass" };

const SWALLOW: QuestionKeyAction = { kind: "swallow" };

/** What a key does in the question tray: Up and Down move the pointer, Enter picks or steps on from a picked choice, Cmd+Enter sends what is answered. */
export function questionKey(
  situation: QuestionKeySituation,
  key: QuestionKeyState,
): QuestionKeyAction {
  if (situation.blocked || key.isComposing || key.keyCode === IME_KEY_CODE) return PASS;

  if (key.key === "Enter" && (key.metaKey || key.ctrlKey) && !key.altKey && !key.shiftKey) {
    return key.repeat ? SWALLOW : { kind: "send-answered" };
  }

  if (key.key === "Escape") return key.repeat ? PASS : { kind: "dismiss" };

  if (key.metaKey || key.ctrlKey || key.altKey || key.shiftKey || situation.from === "other") {
    return PASS;
  }

  switch (key.key) {
    case "ArrowUp":
    case "ArrowDown":
      return { kind: "move", step: key.key === "ArrowDown" ? 1 : -1 };
    case "ArrowLeft":
    case "ArrowRight":
      return situation.from === "choice" ? SWALLOW : PASS;
    case "Enter":
      if (key.repeat) return SWALLOW;

      if (situation.picked && !situation.multiple) return { kind: "advance" };

      return situation.from === "typed" ? SWALLOW : { kind: "pick" };
    default:
      return PASS;
  }
}
