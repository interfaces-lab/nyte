import type { ChatsEntry, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { createContext, useContext } from "react";
import type { ComponentProps } from "react";
import type { ChatCanvases } from "../canvas/canvas-context.ts";
import type { ChatModelChip } from "../models/chat-model-chip.tsx";
import type { ReadBlob } from "./tools/edit-diff.ts";

/** What a failed run's row offers: compacting the chat, and the chat's model chip to switch. */
export interface TranscriptRecovery {
  /** Summarizes the chat so far, resolving once the compaction lands. */
  readonly compact: () => Promise<void>;
  readonly model: ComponentProps<typeof ChatModelChip>;
}

/**
 * NEW GLUE, standing in for the old transcript scope: which chat the transcript shows, and how
 * its rows read a whole entry the snapshot holds cut short.
 */
export interface TranscriptScope {
  readonly chatId: IdChat;
  readonly readEntry: (entry: IdEntry) => Promise<ChatsEntry>;
  /** Reads a blob an edit kept, in the chat's folder; absent for a chat with none. */
  readonly readBlob?: ReadBlob;
  /** Opens a web page a tool row names, as the transcript's links do. */
  readonly openUrl?: (url: string) => void;
  readonly canvases?: ChatCanvases;
  readonly recovery?: TranscriptRecovery;
}

export const TranscriptScopeContext = createContext<TranscriptScope | undefined>(undefined);

export function useTranscriptScope(): TranscriptScope | undefined {
  return useContext(TranscriptScopeContext);
}

/** What a row asks of the transcript's scroll, as the old `useTranscriptControls` offered. */
export interface TranscriptControls {
  /** Reading anchored on `element`: starting an edit holds its row in place (rule 7). */
  readonly hold: (element: Element) => void;
  /** Brings `element` back above the composer: typing in an edit keeps its box in view (rule 12). */
  readonly reveal: (element: Element) => void;
}

export const TranscriptControlsContext = createContext<TranscriptControls | undefined>(undefined);

export function useTranscriptControls(): TranscriptControls | undefined {
  return useContext(TranscriptControlsContext);
}
