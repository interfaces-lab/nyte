import type { StoreDelivery as Delivery } from "@nyte-ai/sdk/server";
import type { StopControl } from "@nyte-ai/sdk/view";

export type ComposerPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "dictating"; readonly base: string }
  | { readonly kind: "submitting" };

interface ComposerMessage {
  readonly kind: "error" | "notice";
  readonly text: string;
}

export interface ComposerState {
  readonly phase: ComposerPhase;
  readonly message: ComposerMessage | undefined;
}

export type ComposerAction =
  | { readonly kind: "dictate"; readonly base: string }
  | { readonly kind: "submit" }
  | { readonly kind: "settle" }
  | { readonly kind: "fail"; readonly text: string }
  | { readonly kind: "notice"; readonly text: string };

const IDLE: ComposerPhase = { kind: "idle" };

export const INITIAL_COMPOSER: ComposerState = { phase: IDLE, message: undefined };

export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.kind) {
    case "dictate":
      return { phase: { kind: "dictating", base: action.base }, message: undefined };
    case "submit":
      return { phase: { kind: "submitting" }, message: undefined };
    case "settle":
      return { ...state, phase: IDLE };
    case "fail":
      return { phase: IDLE, message: { kind: "error", text: action.text } };
    case "notice":
      return { ...state, message: { kind: "notice", text: action.text } };
    default: {
      const exhaustive: never = action;

      return exhaustive;
    }
  }
}

type MainAction =
  | { readonly kind: "stop-dictation" }
  | { readonly kind: "busy"; readonly label: string }
  | { readonly kind: "send"; readonly label: string; readonly blocked: boolean }
  | { readonly kind: "dictate"; readonly disabled: boolean };

export interface Trailing {
  readonly stop?: StopControl;
  readonly main: MainAction;
}

interface TrailingInput {
  phase: ComposerPhase;
  hasContent: boolean;
  preparing: boolean;
  blocked: boolean;
  running: boolean;
  stop: StopControl;
  delivery: Delivery;
  editing: boolean;
  answer?: { readonly last: boolean };
}

export function trailingAction(input: TrailingInput): Trailing {
  const main = mainAction(input);

  return input.running && main.kind !== "stop-dictation" ? { stop: input.stop, main } : { main };
}

function mainAction(input: TrailingInput): MainAction {
  const label = input.editing
    ? "Save message"
    : input.answer !== undefined
      ? answerLabel(input.answer.last)
      : sendLabel(input.running, input.delivery);

  switch (input.phase.kind) {
    case "dictating":
      return { kind: "stop-dictation" };
    case "submitting":
      return { kind: "busy", label };
    case "idle":
      break;
    default: {
      const exhaustive: never = input.phase;

      return exhaustive;
    }
  }

  if (input.hasContent) {
    return { kind: "send", label, blocked: input.blocked || input.preparing };
  }

  return { kind: "dictate", disabled: input.preparing };
}

function answerLabel(last: boolean): string {
  return last ? "Send answer" : "Next question";
}

function sendLabel(running: boolean, delivery: Delivery): string {
  if (!running) return "Send message";

  return delivery === "queue" ? "Queue message" : "Steer response";
}

export type ComposerStatus =
  | { readonly kind: "error"; readonly text: string }
  | { readonly kind: "blocked"; readonly text: string }
  | { readonly kind: "queued"; readonly text: string }
  | { readonly kind: "limit" }
  | { readonly kind: "notice"; readonly text: string };

export function composerStatus(input: {
  state: ComposerState;
  blocked: string | undefined;
  queued: string | undefined;
  atLimit: boolean;
}): ComposerStatus | undefined {
  const state = input.state;

  if (state.message?.kind === "error") return { kind: "error", text: state.message.text };

  if (input.blocked !== undefined) return { kind: "blocked", text: input.blocked };

  if (input.queued !== undefined) return { kind: "queued", text: input.queued };

  if (input.atLimit) return { kind: "limit" };

  if (state.message?.kind === "notice") return { kind: "notice", text: state.message.text };

  return undefined;
}
