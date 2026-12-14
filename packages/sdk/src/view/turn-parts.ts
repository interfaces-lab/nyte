import { QUESTION_TOOL } from "./ask-calls.ts";
import { showsText, showsThinking, showsTool } from "./tool-words.ts";
import type { TextMessage, ThinkingMessage, ToolMessage } from "./tool-words.ts";
import type { Message } from "./work-to-messages.ts";

/** A message that shows inside a step group: a thought or a tool call. */
export type StepMessage = ThinkingMessage | ToolMessage;

/**
 * A turn's messages as the transcript lays them out: parts, step groups, subagents and the
 * response.
 */
export type TranscriptDisplayPart =
  | { readonly kind: "part"; readonly message: Message }
  | { readonly kind: "step"; readonly messages: readonly StepMessage[] }
  | { readonly kind: "agents"; readonly messages: readonly ToolMessage[] }
  | { readonly kind: "response"; readonly messages: readonly TextMessage[] };

/** Where one message goes in the transcript's layout; see {@linkcode transcriptSlot}. */
export type TranscriptSlot =
  | { readonly kind: "await" }
  | { readonly kind: "blank" }
  | { readonly kind: "agents"; readonly message: ToolMessage }
  | { readonly kind: "response"; readonly message: TextMessage }
  | { readonly kind: "step"; readonly message: StepMessage }
  | { readonly kind: "part"; readonly message: Message };

/** Where one message goes in the transcript's layout. */
export function transcriptSlot(message: Message): TranscriptSlot {
  if (showsTool(message)) {
    if (message.state.name === QUESTION_TOOL) return { kind: "part", message };

    if (message.state.class.kind === "delegate") {
      const { role } = message.state.class;

      if (role === "await") return { kind: "await" };

      if (role === "task" || role === "create") return { kind: "agents", message };
    }

    return { kind: "step", message };
  }

  if (showsText(message)) {
    return /\S/u.test(message.state.markdown) ? { kind: "response", message } : { kind: "blank" };
  }

  if (showsThinking(message)) return { kind: "step", message };

  return { kind: "part", message };
}

/**
 * Groups a turn's messages into {@linkcode TranscriptDisplayPart} runs. The agents a script
 * started follow the script as the agents its turn started do, out of its step group.
 */
export function displayTranscriptParts(turn: readonly Message[]): TranscriptDisplayPart[] {
  const messages = turn.flatMap((message) => [
    message,
    ...((showsTool(message) && message.calls) || []).filter(
      (call) => transcriptSlot(call).kind === "agents",
    ),
  ]);
  const display: TranscriptDisplayPart[] = [];

  let open:
    | { readonly kind: "step"; readonly messages: StepMessage[] }
    | { readonly kind: "agents"; readonly messages: ToolMessage[] }
    | { readonly kind: "response"; readonly messages: TextMessage[] }
    | undefined;

  for (const message of messages) {
    const slot = transcriptSlot(message);

    switch (slot.kind) {
      case "await":
        break;
      case "blank":
        if (open?.kind === "agents") open = undefined;
        break;
      case "agents":
        if (open?.kind === "agents") open.messages.push(slot.message);
        else {
          open = { kind: "agents", messages: [slot.message] };
          display.push(open);
        }
        break;
      case "response":
        if (open?.kind === "response") open.messages.push(slot.message);
        else {
          open = { kind: "response", messages: [slot.message] };
          display.push(open);
        }
        break;
      case "step":
        if (open?.kind === "step") open.messages.push(slot.message);
        else {
          open = { kind: "step", messages: [slot.message] };
          display.push(open);
        }
        break;
      case "part":
        open = undefined;
        display.push(slot);
        break;
      default: {
        const _exhaustive: never = slot;

        return _exhaustive;
      }
    }
  }

  return display;
}
