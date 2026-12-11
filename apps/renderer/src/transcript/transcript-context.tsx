import { createContext, useContext } from "react";
import type { ChatsEntry, IdChat, IdEntry } from "@nyte-ai/sdk/server";
import type { TaskState } from "../components/task-mark.tsx";
import type { FeedRegistry } from "../feeds/connection.ts";
import type { WorkSnapshot } from "../feeds/types.ts";
import type { ProseFileTarget } from "../markdown/prose.tsx";
import type { ToolCallDensity } from "./presentation.ts";

export interface SubagentSummary {
  readonly id: IdChat;
  readonly title: string;
  readonly state: TaskState;
  readonly model?: string;
  readonly activity?: string;
  readonly unread?: boolean;
  readonly children?: readonly SubagentSummary[];
}

export interface TranscriptControls {
  readonly end: () => void;
  readonly hold: (element: Element) => void;
  readonly keep: (element: Element) => () => void;
  readonly page: (direction: 1 | -1) => void;
  readonly reveal: (element: Element) => void;
  readonly history: () => void;
}

export interface TranscriptCallbacks {
  readonly onReadEntry?: (entryId: IdEntry) => Promise<ChatsEntry | undefined>;
  readonly onLoadEarlier?: () => Promise<number>;
  readonly onEditTurn?: (turnId: IdEntry, text: string) => Promise<void>;
  readonly onSwitchBranch?: (turnId: IdEntry, direction: -1 | 1) => Promise<void> | void;
  readonly onFork?: (entryId: IdEntry) => Promise<void> | void;
  readonly onCompact?: () => Promise<void>;
  readonly onOpenChanges?: (path: string | null) => void;
  readonly onOpenFile?: (target: ProseFileTarget) => void;
  readonly onOpenUrl?: (url: string) => void;
  readonly onRequestSubagents?: () => void;
  readonly onOpenSubagent?: (chatId: IdChat) => void;
  readonly onOpenSettings?: (section: string) => void;
  readonly onSwitchModel?: () => void;
  readonly onRetry?: () => void;
  readonly focusComposer?: () => void;
}

export interface TranscriptScopeValue extends TranscriptCallbacks {
  readonly chatId: IdChat;
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
  readonly registry: FeedRegistry | undefined;
  readonly workByTurn: ReadonlyMap<IdEntry, WorkSnapshot> | undefined;
  readonly entriesById: ReadonlyMap<IdEntry, ChatsEntry> | undefined;
  readonly subagentsById: ReadonlyMap<IdChat, SubagentSummary> | undefined;
  readonly historyStalled: boolean;
  readonly controls: TranscriptControls;
  readonly setDock: (dock: HTMLDivElement | null) => void;
  readonly readEntry: (entryId: IdEntry) => Promise<ChatsEntry | undefined>;
}

const ignore = (): void => {};

export const NO_TRANSCRIPT_CONTROLS: TranscriptControls = {
  end: ignore,
  hold: ignore,
  keep: () => ignore,
  page: ignore,
  reveal: ignore,
  history: ignore,
};

export const TranscriptContext = createContext<TranscriptScopeValue | null>(null);

export function useTranscriptScope(): TranscriptScopeValue | undefined {
  return useContext(TranscriptContext) ?? undefined;
}

export function useTranscriptControls(): TranscriptControls {
  return useContext(TranscriptContext)?.controls ?? NO_TRANSCRIPT_CONTROLS;
}

export function useTranscriptDock(): (dock: HTMLDivElement | null) => void {
  return useContext(TranscriptContext)?.setDock ?? ignore;
}
