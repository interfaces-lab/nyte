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

type OpenPart =
  | { readonly kind: "step"; readonly messages: StepMessage[] }
  | { readonly kind: "agents"; readonly messages: ToolMessage[] }
  | { readonly kind: "response"; readonly messages: TextMessage[] };

type SharedOpenPart = Exclude<TranscriptDisplayPart, { readonly kind: "part" }>;

interface DisplayPrefixCache {
  readonly turn: readonly Message[];
  readonly display: readonly TranscriptDisplayPart[];
  readonly displayLen: number[];
  readonly lastGroupLen: number[];
}

const displayPrefixCache = new WeakMap<Message, DisplayPrefixCache>();

/**
 * Groups a turn's messages into {@linkcode TranscriptDisplayPart} runs. The agents a script
 * started follow the script as the agents its turn started do, out of its step group.
 */
export function displayTranscriptParts(turn: readonly Message[]): TranscriptDisplayPart[] {
  const length = turn.length;
  if (length === 0) return [];

  const first = turn[0];
  const prev = first === undefined ? undefined : displayPrefixCache.get(first);
  let display: TranscriptDisplayPart[];
  let displayLen: number[];
  let lastGroupLen: number[];
  let open: OpenPart | undefined;
  let sharedOpen: SharedOpenPart | undefined;
  let startIndex = 0;

  if (prev !== undefined) {
    const limit = Math.min(length, prev.turn.length);
    let matched = 0;
    while (matched < limit && turn[matched] === prev.turn[matched]) {
      matched += 1;
    }

    if (matched === length && matched === prev.turn.length) {
      return prev.display.slice();
    }

    if (matched > 0) {
      const dLen = prev.displayLen[matched - 1] ?? 0;
      const gLen = prev.lastGroupLen[matched - 1] ?? -1;
      display = dLen === 0 ? [] : prev.display.slice(0, dLen);
      if (dLen > 0 && gLen >= 0) {
        const lastPart = prev.display[dLen - 1];
        if (lastPart !== undefined && lastPart.kind !== "part") {
          if (lastPart.messages.length === gLen) {
            sharedOpen = lastPart;
          } else {
            switch (lastPart.kind) {
              case "step":
                open = { kind: "step", messages: lastPart.messages.slice(0, gLen) };
                break;
              case "agents":
                open = { kind: "agents", messages: lastPart.messages.slice(0, gLen) };
                break;
              case "response":
                open = { kind: "response", messages: lastPart.messages.slice(0, gLen) };
                break;
              default: {
                const _exhaustive: never = lastPart;
                return _exhaustive;
              }
            }
            display[dLen - 1] = open;
          }
        }
      }
      if (first !== undefined) displayPrefixCache.delete(first);
      displayLen = prev.displayLen;
      displayLen.length = matched;
      lastGroupLen = prev.lastGroupLen;
      lastGroupLen.length = matched;
      startIndex = matched;
    } else {
      display = [];
      displayLen = [];
      lastGroupLen = [];
    }
  } else {
    display = [];
    displayLen = [];
    lastGroupLen = [];
  }

  const append = (message: Message): void => {
    const slot = transcriptSlot(message);

    switch (slot.kind) {
      case "await":
        break;
      case "blank":
        if (open?.kind === "agents") open = undefined;
        if (sharedOpen?.kind === "agents") sharedOpen = undefined;
        break;
      case "agents":
        if (open?.kind === "agents") {
          open.messages.push(slot.message);
        } else if (sharedOpen?.kind === "agents") {
          open = { kind: "agents", messages: [...sharedOpen.messages, slot.message] };
          sharedOpen = undefined;
          display[display.length - 1] = open;
        } else {
          sharedOpen = undefined;
          open = { kind: "agents", messages: [slot.message] };
          display.push(open);
        }
        break;
      case "response":
        if (open?.kind === "response") {
          open.messages.push(slot.message);
        } else if (sharedOpen?.kind === "response") {
          open = { kind: "response", messages: [...sharedOpen.messages, slot.message] };
          sharedOpen = undefined;
          display[display.length - 1] = open;
        } else {
          sharedOpen = undefined;
          open = { kind: "response", messages: [slot.message] };
          display.push(open);
        }
        break;
      case "step":
        if (open?.kind === "step") {
          open.messages.push(slot.message);
        } else if (sharedOpen?.kind === "step") {
          open = { kind: "step", messages: [...sharedOpen.messages, slot.message] };
          sharedOpen = undefined;
          display[display.length - 1] = open;
        } else {
          sharedOpen = undefined;
          open = { kind: "step", messages: [slot.message] };
          display.push(open);
        }
        break;
      case "part":
        open = undefined;
        sharedOpen = undefined;
        display.push(slot);
        break;
      default: {
        const _exhaustive: never = slot;
        return _exhaustive;
      }
    }
  };

  for (let i = startIndex; i < length; i++) {
    const message = turn[i];
    if (message !== undefined) {
      append(message);
      if (showsTool(message) && message.calls !== undefined) {
        for (let j = 0; j < message.calls.length; j++) {
          const call = message.calls[j];
          if (call !== undefined && transcriptSlot(call).kind === "agents") append(call);
        }
      }
    }
    displayLen.push(display.length);
    const active = open ?? sharedOpen;
    lastGroupLen.push(active === undefined ? -1 : active.messages.length);
  }

  if (first !== undefined) {
    displayPrefixCache.set(first, {
      turn,
      display: display.slice(),
      displayLen,
      lastGroupLen,
    });
  }

  return display;
}
