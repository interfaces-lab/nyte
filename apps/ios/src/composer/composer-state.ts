import type { Delivery } from "@nyte-ai/sdk";

/**
 * What the composer is doing: waiting for input, taking dictation over `base`, preparing photos
 * (holding a strip slot for a photo picked from the hold tray), or handing a message over.
 */
export type ComposerPhase =
  | { readonly kind: "idle" }
  | { readonly kind: "dictating"; readonly base: string }
  | { readonly kind: "staging"; readonly reserved: boolean }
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
  | { readonly kind: "stage"; readonly reserved: boolean }
  | { readonly kind: "submit" }
  | { readonly kind: "settle" }
  | { readonly kind: "fail"; readonly text: string }
  | { readonly kind: "notice"; readonly text: string };

const IDLE: ComposerPhase = { kind: "idle" };

export const INITIAL_COMPOSER: ComposerState = { phase: IDLE, message: undefined };

/** Each new step clears the last message; settling keeps it, so a command's output stays. */
export function composerReducer(state: ComposerState, action: ComposerAction): ComposerState {
  switch (action.kind) {
    case "dictate":
      return { phase: { kind: "dictating", base: action.base }, message: undefined };
    case "stage":
      return { phase: { kind: "staging", reserved: action.reserved }, message: undefined };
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

/** The capsule's trailing control. The mic is its resting state; Send or Stop replaces it. */
export type Trailing =
  | { readonly kind: "stop-dictation" }
  | { readonly kind: "busy"; readonly label: string }
  | { readonly kind: "send"; readonly label: string; readonly blocked: boolean }
  | { readonly kind: "stop"; readonly stopping: boolean }
  | { readonly kind: "dictate"; readonly disabled: boolean };

export function trailingAction(input: {
  phase: ComposerPhase;
  hasContent: boolean;
  blocked: boolean;
  running: boolean;
  stopping: boolean;
  delivery: Delivery;
}): Trailing {
  const label = sendLabel(input.running, input.delivery);

  switch (input.phase.kind) {
    case "dictating":
      return { kind: "stop-dictation" };
    case "submitting":
      return { kind: "busy", label };
    case "staging":
    case "idle":
      break;
    default: {
      const exhaustive: never = input.phase;

      return exhaustive;
    }
  }

  if (input.hasContent) {
    return { kind: "send", label, blocked: input.blocked || input.phase.kind === "staging" };
  }

  if (input.running) return { kind: "stop", stopping: input.stopping };

  return { kind: "dictate", disabled: input.phase.kind !== "idle" };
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
  | { readonly kind: "preparing" }
  | { readonly kind: "limit" }
  | { readonly kind: "notice"; readonly text: string };

export function composerStatus(input: {
  state: ComposerState;
  sessionError: string | undefined;
  blocked: string | undefined;
  queued: string | undefined;
  atLimit: boolean;
}): ComposerStatus | undefined {
  const state = input.state;

  if (state.message?.kind === "error") return { kind: "error", text: state.message.text };

  if (input.sessionError !== undefined) return { kind: "error", text: input.sessionError };

  if (input.blocked !== undefined) return { kind: "blocked", text: input.blocked };

  if (input.queued !== undefined) return { kind: "queued", text: input.queued };

  if (state.phase.kind === "staging" && !state.phase.reserved) return { kind: "preparing" };

  if (input.atLimit) return { kind: "limit" };

  if (state.message?.kind === "notice") return { kind: "notice", text: state.message.text };

  return undefined;
}
