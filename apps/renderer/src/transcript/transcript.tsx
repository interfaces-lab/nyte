import { useRef, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import type {
  ChatsEntry,
  ChatsRunView,
  ChatsTurn,
  IdChat,
  IdEntry,
  IdRun,
} from "@nyte-ai/sdk/server";
import type { FeedRegistry } from "../feeds/connection.ts";
import type { TurnsSnapshot, WorkSnapshot } from "../feeds/types.ts";
import { ProseProvider } from "../markdown/prose.tsx";
import type { MentionFile } from "../references/message-references.ts";
import { entrySpokenText } from "./presentation.ts";
import type { ToolCallDensity } from "./presentation.ts";
import { TimelineRowView, buildTimelineRows, estimateTimelineRowSize } from "./timeline.tsx";
import type { TimelineRow } from "./timeline.tsx";
import { TranscriptContext } from "./transcript-context.tsx";
import type {
  SubagentSummary,
  TranscriptCallbacks,
  TranscriptControls,
  TranscriptScopeValue,
} from "./transcript-context.tsx";
import { TranscriptScroller } from "./transcript-scroller.tsx";

export { TranscriptButton, TranscriptScroller } from "./transcript-scroller.tsx";

interface EarlierState {
  readonly scope: string;
  readonly turns: readonly ChatsTurn[];
  readonly runs: readonly ChatsRunView[];
  readonly earlier: IdEntry | undefined;
  readonly loading: boolean;
}

export interface TranscriptProps extends TranscriptCallbacks {
  readonly registry?: FeedRegistry;
  readonly chatId: IdChat;
  readonly snapshot: TurnsSnapshot | undefined;
  readonly loading?: boolean;
  readonly error?: string | undefined;
  readonly density?: ToolCallDensity;
  readonly cwd?: string;
  readonly workByTurn?: ReadonlyMap<IdEntry, WorkSnapshot>;
  readonly entriesById?: ReadonlyMap<IdEntry, ChatsEntry>;
  readonly subagentsById?: ReadonlyMap<IdChat, SubagentSummary>;
  readonly files?: readonly MentionFile[];
  readonly unreadTurnId?: IdEntry;
  readonly dock?: HTMLDivElement | null;
  readonly viewportRef?: (viewport: HTMLDivElement | null) => void;
  readonly onRemoveInboxItem?: (itemId: IdEntry) => void;
  readonly onDeliverInbox?: () => void;
}

const ignore = (): void => {};

export function Transcript({
  registry,
  chatId,
  snapshot,
  loading = false,
  error,
  density = "compact",
  cwd: cwdProp,
  workByTurn,
  entriesById,
  subagentsById,
  files,
  unreadTurnId,
  dock: externalDock,
  viewportRef,
  onReadEntry,
  onLoadEarlier,
  onEditTurn,
  onSwitchBranch,
  onFork,
  onCompact,
  onOpenChanges,
  onOpenFile,
  onOpenUrl,
  onRequestSubagents,
  onOpenSubagent,
  onOpenSettings,
  onSwitchModel,
  onRetry,
  onRemoveInboxItem,
  onDeliverInbox,
  focusComposer,
}: TranscriptProps): ReactElement {
  const [internalDock, setInternalDock] = useState<HTMLDivElement | null>(null);
  const [branchError, setBranchError] = useState<{ chat: IdChat; message: string }>();
  const [historyStalled, setHistoryStalled] = useState(false);
  const [earlierState, setEarlierState] = useState<EarlierState | undefined>(undefined);
  const [expandedTexts, setExpandedTexts] = useState<ReadonlyMap<IdEntry, string>>(() => new Map());
  const [expandingIds, setExpandingIds] = useState<ReadonlySet<IdEntry>>(() => new Set());
  const [loadedEntries, setLoadedEntries] = useState<ReadonlyMap<IdEntry, ChatsEntry>>(
    () => new Map(),
  );

  const controlsRef = useRef<TranscriptControls | null>(null);
  const [controls] = useState((): TranscriptControls => ({
    end: () => controlsRef.current?.end(),
    hold: (element) => controlsRef.current?.hold(element),
    keep: (element) => controlsRef.current?.keep(element) ?? ignore,
    page: (direction) => controlsRef.current?.page(direction),
    reveal: (element) => controlsRef.current?.reveal(element),
    history: () => controlsRef.current?.history(),
  }));

  const scopeKey = `${chatId}:${snapshot?.earlier ?? ""}`;
  const activeEarlier = earlierState?.scope === scopeKey ? earlierState : undefined;
  const earlierCursor = activeEarlier !== undefined ? activeEarlier.earlier : snapshot?.earlier;
  const allTurns = [...(activeEarlier?.turns ?? []), ...(snapshot?.turns ?? [])];

  const runsById = new Map<IdRun, ChatsRunView>();
  for (const run of activeEarlier?.runs ?? []) runsById.set(run.id, run);
  for (const run of snapshot?.runs ?? []) runsById.set(run.id, run);

  const mergedEntries = new Map<IdEntry, ChatsEntry>(loadedEntries);
  if (entriesById !== undefined) {
    for (const [id, entry] of entriesById) mergedEntries.set(id, entry);
  }

  const cwd = cwdProp ?? snapshot?.chat.folder;
  const dock = externalDock ?? internalDock;

  const readEntry = async (entryId: IdEntry): Promise<ChatsEntry | undefined> => {
    const existing = mergedEntries.get(entryId);

    if (existing !== undefined) return existing;

    const entry =
      onReadEntry !== undefined
        ? await onReadEntry(entryId)
        : registry !== undefined
          ? (await registry.connection.call("entries.read", { chat: chatId, entry: entryId })).entry
          : undefined;

    if (entry !== undefined) {
      setLoadedEntries((current) => {
        const next = new Map(current);
        next.set(entryId, entry);

        return next;
      });
    }

    return entry;
  };

  const handleLoadEarlier = async (): Promise<number> => {
    if (onLoadEarlier !== undefined) return onLoadEarlier();
    if (earlierCursor === undefined || activeEarlier?.loading === true || registry === undefined) {
      return 0;
    }

    const requestScope = scopeKey;
    const before = earlierCursor;

    setEarlierState((prev) => {
      const base = prev?.scope === requestScope ? prev : undefined;

      return {
        scope: requestScope,
        turns: base?.turns ?? [],
        runs: base?.runs ?? [],
        earlier: before,
        loading: true,
      };
    });

    try {
      const page = await registry.connection.call("turns.list", { chat: chatId, before });

      setEarlierState((prev) => {
        const base = prev?.scope === requestScope ? prev : undefined;

        return {
          scope: requestScope,
          turns: [...page.turns, ...(base?.turns ?? [])],
          runs: [...page.runs, ...(base?.runs ?? [])],
          earlier: page.earlier,
          loading: false,
        };
      });

      return page.turns.length;
    } catch {
      setEarlierState((prev) => {
        const base = prev?.scope === requestScope ? prev : undefined;

        return {
          scope: requestScope,
          turns: base?.turns ?? [],
          runs: base?.runs ?? [],
          earlier: before,
          loading: false,
        };
      });

      return 0;
    }
  };

  const handleExpandEntry = (entryId: IdEntry): void => {
    if (expandingIds.has(entryId) || expandedTexts.has(entryId)) return;
    setExpandingIds((prev) => new Set([...prev, entryId]));

    void readEntry(entryId)
      .then((entry) => {
        if (entry === undefined) return;
        const fullText = entrySpokenText(entry);
        setExpandedTexts((prev) => {
          const next = new Map(prev);
          next.set(entryId, fullText);

          return next;
        });
      })
      .finally(() => {
        setExpandingIds((prev) => {
          const next = new Set(prev);
          next.delete(entryId);

          return next;
        });
      });
  };

  const selectBranch = async (turnId: IdEntry, direction: -1 | 1): Promise<void> => {
    const branch = allTurns.find((item) => item.id === turnId)?.branch;
    const tip = direction < 0 ? branch?.prev : branch?.next;
    if (registry === undefined || tip === undefined) return;
    setBranchError(undefined);
    try {
      await registry.connection.call("chats.move", { chat: chatId, entry: tip });
    } catch (cause: unknown) {
      setBranchError({
        chat: chatId,
        message: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  const defaultEditTurn =
    onEditTurn ??
    (registry !== undefined
      ? async (turnId: IdEntry, nextText: string): Promise<void> => {
          const turn = allTurns.find((candidate) => candidate.id === turnId);
          await registry.connection.call("chats.edit", {
            files: turn?.files?.map(({ path }) => ({ path })),
            chat: chatId,
            id: `entry_${crypto.randomUUID()}`,
            entry: turnId,
            text: nextText,
          });
        }
      : undefined);

  const defaultFork =
    onFork ??
    (registry !== undefined
      ? async (entryId: IdEntry): Promise<void> => {
          await registry.connection.call("chats.fork", {
            chat: chatId,
            id: `chat_${crypto.randomUUID()}`,
            entry: entryId,
          });
        }
      : undefined);

  const defaultCompact =
    onCompact ??
    (registry !== undefined
      ? async (): Promise<void> => {
          await registry.connection.call("chats.compact", {
            chat: chatId,
            id: `entry_${crypto.randomUUID()}`,
          });
        }
      : undefined);

  const rows: readonly TimelineRow[] = buildTimelineRows({
    turns: allTurns,
    runsById,
    live: snapshot?.live,
    inbox: snapshot?.inbox ?? [],
    held: snapshot?.chat.held === true,
    earlierCursor,
    loadingEarlier: activeEarlier?.loading === true,
    loading,
    error: error ?? (branchError?.chat === chatId ? branchError.message : undefined),
    unreadTurnId,
    hasPreloadedWork: (turnId) => workByTurn?.has(turnId) === true,
  });

  const scopeValue: TranscriptScopeValue = {
    chatId,
    cwd,
    density,
    registry,
    workByTurn,
    entriesById: mergedEntries,
    subagentsById,
    historyStalled,
    controls,
    setDock: setInternalDock,
    readEntry,
    onReadEntry,
    onLoadEarlier: earlierCursor !== undefined ? handleLoadEarlier : onLoadEarlier,
    onEditTurn: defaultEditTurn,
    onSwitchBranch: onSwitchBranch ?? (registry === undefined ? undefined : selectBranch),
    onFork: defaultFork,
    onCompact: defaultCompact,
    onOpenChanges,
    onOpenFile,
    onOpenUrl,
    onRequestSubagents,
    onOpenSubagent,
    onOpenSettings,
    onSwitchModel,
    onRetry,
    focusComposer,
  };

  const renderRow = (index: number): ReactNode => {
    const row = rows[index];

    if (row === undefined) return null;

    return (
      <TimelineRowView
        row={row}
        cwd={cwd}
        density={density}
        expandedTexts={expandedTexts}
        expandingIds={expandingIds}
        onExpandEntry={handleExpandEntry}
        onRemoveInboxItem={onRemoveInboxItem}
        onDeliverInbox={onDeliverInbox}
      />
    );
  };

  return (
    <TranscriptContext value={scopeValue}>
      <ProseProvider
        value={{
          files,
          cwd,
          onOpenFile,
          onOpenUrl,
          onOpenAgent: onOpenSubagent,
        }}
      >
        <TranscriptScroller
          key={chatId}
          chatId={chatId}
          rows={rows}
          ready={!loading && snapshot !== undefined}
          dock={dock}
          controlsRef={controlsRef}
          viewportRef={viewportRef}
          loadEarlier={earlierCursor !== undefined ? handleLoadEarlier : undefined}
          onHistoryStalledChange={setHistoryStalled}
          estimateSize={(index) => estimateTimelineRowSize(rows[index])}
          renderRow={renderRow}
        />
      </ProseProvider>
    </TranscriptContext>
  );
}
