import type { StoreDelivery as Delivery } from "@nyte-ai/sdk/server";
import type { StopControl } from "@nyte-ai/sdk/view";

/**
 * What the composer is doing: waiting for input, taking dictation over `base`, or handing a
 * message over. Photos on their way into the strip aren't a phase; they only hold Send back.
 */
export type ComposerPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "dictating"; readonly base: string }
  | { readonly kind: "submitting" };

/** The composer's one message: what went wrong, or what a command printed. */
export interface ComposerMessage {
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
  | { readonly kind: "reset" }
  | { readonly kind: "fail"; readonly text: string }
  | { readonly kind: "notice"; readonly text: string };

const IDLE: ComposerPhase = { kind: "idle" };

export const INITIAL_COMPOSER: ComposerState = { phase: IDLE, message: undefined };

/** Each new step clears the last message; settling keeps it, so a command's output stays. */
export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.kind) {
    case "dictate":
      return { phase: { kind: "dictating", base: action.base }, message: undefined };
    case "submit":
      return { phase: { kind: "submitting" }, message: undefined };
    case "settle":
      return { ...state, phase: IDLE };
    case "reset":
      return INITIAL_COMPOSER;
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

/** The capsule's trailing control. The mic is its resting state; Send or Stop replaces it. */
export type Trailing =
  | { readonly kind: "stop-dictation" }
  | { readonly kind: "busy"; readonly label: string }
  | { readonly kind: "send"; readonly label: string; readonly blocked: boolean }
  | { readonly kind: "stop"; readonly control: StopControl }
  | { readonly kind: "dictate"; readonly disabled: boolean };

export function trailingAction(input: {
  phase: ComposerPhase;
  hasContent: boolean;
  /** Whether a photo is still on its way into the strip, which Send waits for. */
  preparing: boolean;
  blocked: boolean;
  running: boolean;
  stop: StopControl;
  delivery: Delivery;
  /** Whether Send saves a message open for editing instead of sending the draft. */
  editing: boolean;
  /** The question Send answers instead, with whether this is its last step. */
  answer?: { readonly last: boolean };
}): Trailing {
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

  if (input.running) return { kind: "stop", control: input.stop };

  return { kind: "dictate", disabled: input.preparing };
}

function answerLabel(last: boolean): string {
  return last ? "Send answer" : "Next question";
}

function sendLabel(running: boolean, delivery: Delivery): string {
  if (!running) return "Send message";

  return delivery === "queue" ? "Queue message" : "Steer response";
}

/** The status line above the capsule, the most pressing one first. */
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
