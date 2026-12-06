import type { Message } from "@nyte-ai/sdk";
import {
  formatWholeDuration,
  showsText,
  showsThinking,
  showsTool,
} from "@nyte-ai/plugin/client/presentation";
import type {
  TextMessage,
  ThinkingMessage,
  ToolMessage,
} from "@nyte-ai/plugin/client/presentation";
import { QUESTION_TOOL } from "@nyte-ai/plugin/question/schema";
import { messageParts, referenceLabel } from "../../references/message-references.ts";

export type StepMessage = ThinkingMessage | ToolMessage;

export type TranscriptDisplayPart =
  | { readonly kind: "part"; readonly message: Message }
  | { readonly kind: "step"; readonly messages: readonly StepMessage[] }
  | { readonly kind: "agents"; readonly messages: readonly ToolMessage[] }
  | { readonly kind: "response"; readonly messages: readonly TextMessage[] };

export type TranscriptSlot =
  | { readonly kind: "await" }
  | { readonly kind: "blank" }
  | { readonly kind: "agents"; readonly message: ToolMessage }
  | { readonly kind: "response"; readonly message: TextMessage }
  | { readonly kind: "step"; readonly message: StepMessage }
  | { readonly kind: "part"; readonly message: Message };

export function transcriptSlot(message: Message): TranscriptSlot {
  if (showsTool(message)) {
    if (message.state.class.kind === "delegate") {
      const { role } = message.state.class;

      if (role === "await") return { kind: "await" };

      if (role === "task" || role === "create") return { kind: "agents", message };
    }

    if (message.state.name === QUESTION_TOOL) return { kind: "part", message };

    return { kind: "step", message };
  }

  if (showsText(message)) {
    return /\S/u.test(message.state.markdown) ? { kind: "response", message } : { kind: "blank" };
  }

  if (showsThinking(message)) return { kind: "step", message };

  return { kind: "part", message };
}

export function displayTranscriptParts(messages: readonly Message[]): TranscriptDisplayPart[] {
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

export function userDisplayText(source: string): string {
  return messageParts(source.replaceAll(/\n{3,}/gu, "\n\n"), { complete: true })
    .map((part) => (part.kind === "text" ? part.text : referenceLabel(part.reference)))
    .join("");
}

export function workedFor(ms: number): string {
  return `Worked for ${formatWholeDuration(Math.ceil(ms / 1000) * 1000)}`;
}

export function replyAge(at: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60_000);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (minutes < 1) return "Just now";

  if (hours < 1) return `${String(minutes)}m ago`;

  if (days < 1) return `${String(hours)}h ago`;

  if (days < 30) return `${String(days)}d ago`;

  return days < 365
    ? `${String(Math.floor(days / 30))}mo ago`
    : `${String(Math.floor(days / 365))}y ago`;
}
