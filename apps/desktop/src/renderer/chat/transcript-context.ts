import type { ChatsEntry, IdChat, IdEntry, IdRun } from "@nyte-ai/sdk/server";
import { createContext, createElement, useContext } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import { ChatCanvasesContext } from "../canvas/canvas-context.ts";
import type { ChatCanvases } from "../canvas/canvas-context.ts";
import type { ChatModelChip } from "../models/chat-model-chip.tsx";
import { AttachmentChatContext } from "../images/blob-image.tsx";
import type { ReadBlob } from "./tools/edit-diff.ts";

export interface TranscriptRecovery {
  readonly compact: () => Promise<void>;
  readonly model: ComponentProps<typeof ChatModelChip>;
  /** The run Try Again goes on with. Absent while the chat has none. */
  readonly retry?: { readonly run: IdRun; readonly go: () => Promise<void> } | undefined;
  readonly newChat?: (() => void) | undefined;
}

export interface TranscriptScope {
  readonly chatId: IdChat;
  readonly readEntry: (entry: IdEntry) => Promise<ChatsEntry>;
  readonly readBlob?: ReadBlob;
  readonly openUrl?: (url: string) => void;
  readonly canvases?: ChatCanvases;
  readonly recovery?: TranscriptRecovery;
  readonly sendObservation?: (run: IdRun) => Promise<void>;
  /** The server is away, so what a run does now is not known. */
  readonly away?: boolean;
}

const TranscriptScopeContext = createContext<TranscriptScope | undefined>(undefined);

export function TranscriptScopeProvider({
  value,
  children,
}: {
  readonly value: TranscriptScope | undefined;
  readonly children: ReactNode;
}): ReactElement {
  return createElement(
    TranscriptScopeContext,
    { value },
    createElement(
      AttachmentChatContext,
      { value: value?.chatId },
      createElement(ChatCanvasesContext, { value: value?.canvases }, children),
    ),
  );
}

export function useTranscriptScope(): TranscriptScope | undefined {
  return useContext(TranscriptScopeContext);
}

export interface TranscriptControls {
  readonly hold: (element: Element) => void;
  readonly reveal: (element: Element) => void;
  readonly follow: () => void;
}

export const TranscriptControlsContext = createContext<TranscriptControls | undefined>(undefined);

export function useTranscriptControls(): TranscriptControls | undefined {
  return useContext(TranscriptControlsContext);
}
