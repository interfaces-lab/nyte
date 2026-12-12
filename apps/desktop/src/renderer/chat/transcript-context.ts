import type { ChatsEntry, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import { createContext, useContext } from "react";
import type { ChatCanvases } from "../canvas/canvas-context.ts";

/**
 * NEW GLUE, standing in for the old transcript scope: which chat the transcript shows, and how
 * its rows read a whole entry the snapshot holds cut short.
 */
export interface TranscriptScope {
  readonly chatId: IdChat;
  readonly readEntry: (entry: IdEntry) => Promise<ChatsEntry>;
  readonly canvases?: ChatCanvases;
}

export const TranscriptScopeContext = createContext<TranscriptScope | undefined>(undefined);

export function useTranscriptScope(): TranscriptScope | undefined {
  return useContext(TranscriptScopeContext);
}

/** What a row asks of the transcript's scroll, as the old `useTranscriptControls` offered. */
export interface TranscriptControls {
  /** Reading anchored on `element`: starting an edit holds its row in place (rule 7). */
  readonly hold: (element: Element) => void;
}

export const TranscriptControlsContext = createContext<TranscriptControls | undefined>(undefined);

export function useTranscriptControls(): TranscriptControls | undefined {
  return useContext(TranscriptControlsContext);
}
