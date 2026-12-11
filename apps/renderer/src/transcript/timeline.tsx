import { props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import type {
  ChatsLive,
  ChatsRunView,
  ChatsTurn,
  IdEntry,
  IdRun,
  StoreItem,
} from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Loader } from "@nyte-ai/ui/loader";
import { MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { ChangesFooter } from "./changes-footer.tsx";
import type { ChangesFooterView } from "./changes-footer.tsx";
import { LiveTurn } from "./live-turn.tsx";
import type { LiveTurnFacts } from "./live-turn.tsx";
import type { ToolCallDensity } from "./presentation.ts";
import { StatusMarker } from "./row-surfaces.tsx";
import { useTranscriptControls, useTranscriptScope } from "./transcript-context.tsx";
import type { RowLayout } from "./transcript-scroll.ts";
import { TranscriptSkeleton } from "./transcript-skeleton.tsx";
import { dividerStyles, messageScrollerStyles } from "./transcript.stylex.ts";
import { TurnAnswerView, TurnFailureView, TurnPromptView, TurnWorkView } from "./turn-view.tsx";

export const EARLIER_ROW = "earlier:";

export type TimelineRow =
  | (RowLayout & { readonly kind: "skeleton" })
  | (RowLayout & { readonly kind: "error"; readonly message: string })
  | (RowLayout & { readonly kind: "earlier"; readonly loading: boolean })
  | (RowLayout & { readonly kind: "divider" })
  | (RowLayout & { readonly kind: "prompt"; readonly turn: ChatsTurn })
  | (RowLayout & {
      readonly kind: "work";
      readonly turn: ChatsTurn;
      readonly run: ChatsRunView | undefined;
      readonly running: boolean;
      readonly live: ChatsLive | undefined;
    })
  | (RowLayout & {
      readonly kind: "answer";
      readonly turn: ChatsTurn;
      readonly run: ChatsRunView | undefined;
      readonly latest: boolean;
      readonly liveText: string;
    })
  | (RowLayout & { readonly kind: "failure"; readonly run: ChatsRunView })
  | (RowLayout & { readonly kind: "changes"; readonly view: ChangesFooterView })
  | (RowLayout & { readonly kind: "retry"; readonly message: string })
  | (RowLayout & { readonly kind: "live"; readonly live: LiveTurnFacts })
  | (RowLayout & {
      readonly kind: "inbox";
      readonly items: readonly StoreItem[];
      readonly held: boolean;
    })
  | (RowLayout & { readonly kind: "empty" });

const OUTSIDE = { group: null, leads: true, sticky: false } as const;

function runIsActive(run: ChatsRunView | undefined): boolean {
  return (
    run?.status === "queued" ||
    run?.status === "running" ||
    run?.status === "stopping" ||
    run?.status === "unresponsive"
  );
}

export function buildTimelineRows({
  turns,
  runsById,
  live,
  inbox,
  held,
  earlierCursor,
  loadingEarlier,
  loading,
  error,
  unreadTurnId,
  hasPreloadedWork,
}: {
  readonly turns: readonly ChatsTurn[];
  readonly runsById: ReadonlyMap<IdRun, ChatsRunView>;
  readonly live: ChatsLive | undefined;
  readonly inbox: readonly StoreItem[];
  readonly held: boolean;
  readonly earlierCursor: IdEntry | undefined;
  readonly loadingEarlier: boolean;
  readonly loading: boolean;
  readonly error: string | undefined;
  readonly unreadTurnId: IdEntry | undefined;
  readonly hasPreloadedWork: (turnId: IdEntry) => boolean;
}): readonly TimelineRow[] {
  const rows: TimelineRow[] = [];

  if (loading && turns.length === 0 && error === undefined) {
    return [{ ...OUTSIDE, key: "skeleton", kind: "skeleton" }];
  }

  if (error !== undefined && turns.length === 0) {
    return [{ ...OUTSIDE, key: "error", kind: "error", message: error }];
  }

  if (earlierCursor !== undefined) {
    rows.push({
      ...OUTSIDE,
      key: `${EARLIER_ROW}${earlierCursor}`,
      kind: "earlier",
      loading: loadingEarlier,
    });
  }

  if (error !== undefined) {
    rows.push({ ...OUTSIDE, key: "error", kind: "error", message: error });
  }

  const liveItems = live?.items ?? [];
  const retrying = liveItems.find((item) => item.kind === "retry")?.text;
  const liveText = liveItems
    .filter((item) => item.kind === "text")
    .map((item) => item.text)
    .join("");
  const liveActivity = liveItems.filter((item) => item.kind === "thinking" || item.kind === "tool");

  for (let index = 0; index < turns.length; index += 1) {
    const turn = turns[index];

    if (turn === undefined) continue;
    const latest = index === turns.length - 1;
    const isLastOfRun = turns[index + 1]?.run !== turn.run;
    const run = runsById.get(turn.run);
    const active = latest && runIsActive(run);
    const group = turn.id;

    if (unreadTurnId === turn.id) {
      rows.push({ ...OUTSIDE, key: `divider:${turn.id}`, kind: "divider" });
    }

    const hasUserPrompt =
      turn.from !== undefined || (turn.text ?? "") !== "" || (turn.files?.length ?? 0) > 0;
    let led = false;

    if (hasUserPrompt) {
      rows.push({
        key: `prompt:${turn.id}`,
        group,
        leads: true,
        sticky: turn.from === undefined,
        kind: "prompt",
        turn,
      });
      led = true;
    }

    const hasWork =
      hasPreloadedWork(turn.id) ||
      (turn.work.steps ?? 0) > 0 ||
      (turn.work.calls ?? 0) > 0 ||
      turn.work.compacted === true ||
      (active && liveActivity.length > 0);

    if (hasWork) {
      rows.push({
        key: `work:${turn.id}`,
        group,
        leads: !led,
        sticky: false,
        kind: "work",
        turn,
        run,
        running: active,
        live: latest ? live : undefined,
      });
      led = true;
    }

    if (turn.answer !== undefined || (latest && liveText !== "")) {
      rows.push({
        key: `answer:${turn.answer?.id ?? turn.id}`,
        group,
        leads: !led,
        sticky: false,
        kind: "answer",
        turn,
        run,
        latest,
        liveText: latest ? liveText : "",
      });
      led = true;
    }

    if (isLastOfRun && run !== undefined) {
      if (run.status === "failed" || run.status === "stopped" || (run.error ?? "") !== "") {
        rows.push({
          key: `failure:${run.id}`,
          group,
          leads: !led,
          sticky: false,
          kind: "failure",
          run,
        });
        led = true;
      }

      if (run.changes !== undefined && run.changes.files.length > 0) {
        rows.push({
          key: `changes:${run.id}`,
          group,
          leads: !led,
          sticky: false,
          kind: "changes",
          view: { kind: "card", files: run.changes.files, more: run.changes.more },
        });
      }
    }
  }

  if (retrying !== undefined && retrying !== "") {
    rows.push({ ...OUTSIDE, key: "retry", kind: "retry", message: retrying });
  }

  const latestTurn = turns.at(-1);
  const latestRun = latestTurn === undefined ? undefined : runsById.get(latestTurn.run);
  const anyActiveRun =
    runIsActive(latestRun) || [...runsById.values()].some((candidate) => runIsActive(candidate));

  if (anyActiveRun && retrying === undefined && liveText === "") {
    const grouped =
      (latestTurn !== undefined &&
        ((latestTurn.work.steps ?? 0) > 0 || (latestTurn.work.calls ?? 0) > 0)) ||
      liveActivity.length > 0;
    const newest = `${latestTurn?.id ?? ""}:${String(latestTurn?.work.steps ?? 0)}:${String(latestTurn?.work.calls ?? 0)}:${String(liveActivity.length)}`;

    rows.push({
      ...OUTSIDE,
      key: "live",
      kind: "live",
      live: {
        state: grouped ? "grouped" : "planning",
        planning: true,
        newest,
      },
    });
  }

  if (inbox.length > 0) {
    rows.push({
      ...OUTSIDE,
      key: "inbox",
      kind: "inbox",
      items: inbox,
      held,
    });
  }

  if (rows.length === 0 && !loading && error === undefined) {
    rows.push({ ...OUTSIDE, key: "empty", kind: "empty" });
  }

  return rows;
}

export function estimateTimelineRowSize(row: TimelineRow | undefined): number {
  if (row === undefined) return 48;

  switch (row.kind) {
    case "skeleton":
      return 320;
    case "error":
    case "earlier":
    case "divider":
    case "retry":
    case "live":
    case "failure":
      return 36;
    case "prompt":
      return 72;
    case "work":
      return 44;
    case "answer":
      return Math.min(
        480,
        Math.max(80, Math.ceil((row.turn.answer?.text.length ?? row.liveText.length) / 3)),
      );
    case "changes":
      return 160;
    case "inbox":
      return 72 + row.items.length * 32;
    case "empty":
      return 120;
  }
}

function EarlierSteps({ loading }: { readonly loading: boolean }): ReactElement {
  const scope = useTranscriptScope();
  const controls = useTranscriptControls();
  const loadable = scope?.onLoadEarlier !== undefined;

  return (
    <StatusMarker role="status">
      {!loadable || (!loading && scope.historyStalled) ? (
        <Button variant="ghost" disabled={!loadable} onClick={() => controls.history()}>
          Show Earlier Steps
        </Button>
      ) : loading ? (
        <>
          <MarkerIcon>
            <Loader />
          </MarkerIcon>
          <MarkerContent>Loading Earlier Steps</MarkerContent>
        </>
      ) : (
        <Button variant="ghost" onClick={() => controls.history()}>
          Load Earlier Turns
        </Button>
      )}
    </StatusMarker>
  );
}

function InboxStrip({
  items,
  held,
  onRemove,
  onDeliver,
}: {
  readonly items: readonly StoreItem[];
  readonly held: boolean;
  readonly onRemove?: (itemId: IdEntry) => void;
  readonly onDeliver?: () => void;
}): ReactElement {
  return (
    <div {...props(messageScrollerStyles.inboxCard, hairline.ring)}>
      <div {...props(text.xs, messageScrollerStyles.inboxHeader)}>
        <span>
          {held ? "Held messages" : "Queued messages"} ({items.length})
        </span>
        {held && onDeliver !== undefined && (
          <Button variant="outline" size="xs" onClick={onDeliver}>
            Send Held Messages
          </Button>
        )}
      </div>
      <div {...props(messageScrollerStyles.inboxList)}>
        {items.map((item) => (
          <div key={item.id} {...props(messageScrollerStyles.inboxItem)}>
            <span {...props(text.xs, messageScrollerStyles.inboxBadge)}>
              {item.delivery === "steer" ? "Steer" : "Queue"}
            </span>
            <span {...props(text.sm, truncate, messageScrollerStyles.inboxText)}>{item.text}</span>
            {onRemove !== undefined && (
              <Button
                variant="ghost"
                size="xs"
                icon="x"
                iconOnly
                aria-label="Remove Queued Message"
                onClick={() => onRemove(item.id)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function TimelineRowView({
  row,
  cwd,
  density,
  expandedTexts,
  expandingIds,
  onExpandEntry,
  onRemoveInboxItem,
  onDeliverInbox,
}: {
  readonly row: TimelineRow;
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
  readonly expandedTexts: ReadonlyMap<IdEntry, string>;
  readonly expandingIds: ReadonlySet<IdEntry>;
  readonly onExpandEntry: (entryId: IdEntry) => void;
  readonly onRemoveInboxItem?: (itemId: IdEntry) => void;
  readonly onDeliverInbox?: () => void;
}): ReactElement | null {
  const scope = useTranscriptScope();

  switch (row.kind) {
    case "skeleton":
      return <TranscriptSkeleton />;
    case "error":
      return (
        <StatusMarker role="alert" variant="destructive">
          {row.message || "Couldn’t load this chat."}
          {scope?.onRetry !== undefined && (
            <>
              {" "}
              <Button variant="ghost" onClick={() => scope.onRetry?.()}>
                Try Again
              </Button>
            </>
          )}
        </StatusMarker>
      );
    case "earlier":
      return <EarlierSteps loading={row.loading} />;
    case "divider":
      return (
        <div data-unread-divider {...props(text.sm, dividerStyles.root)}>
          <span aria-hidden {...props(dividerStyles.rule)} />
          <span {...props(dividerStyles.label)}>
            New<span {...props(srOnly)}> messages below</span>
          </span>
          <span aria-hidden {...props(dividerStyles.rule)} />
        </div>
      );
    case "prompt":
      return (
        <TurnPromptView
          turn={row.turn}
          expandedText={expandedTexts.get(row.turn.id)}
          expanding={expandingIds.has(row.turn.id)}
          onExpand={() => onExpandEntry(row.turn.id)}
        />
      );
    case "work":
      return (
        <TurnWorkView
          turn={row.turn}
          run={row.run}
          running={row.running}
          live={row.live}
          cwd={cwd}
          density={density}
        />
      );
    case "answer": {
      const answerId = row.turn.answer?.id;

      return (
        <TurnAnswerView
          turn={row.turn}
          run={row.run}
          latest={row.latest}
          liveText={row.liveText}
          expandedText={answerId === undefined ? undefined : expandedTexts.get(answerId)}
          expanding={answerId !== undefined && expandingIds.has(answerId)}
          onExpand={answerId === undefined ? undefined : () => onExpandEntry(answerId)}
        />
      );
    }
    case "failure":
      return <TurnFailureView run={row.run} />;
    case "changes":
      return <ChangesFooter view={row.view} />;
    case "retry":
      return (
        <StatusMarker role="status" variant="retrying" title={row.message}>
          Retrying…
        </StatusMarker>
      );
    case "live":
      return <LiveTurn live={row.live} />;
    case "inbox":
      return (
        <InboxStrip
          items={row.items}
          held={row.held}
          onRemove={onRemoveInboxItem}
          onDeliver={onDeliverInbox}
        />
      );
    case "empty":
      return (
        <div {...props(text.sm, messageScrollerStyles.emptyState)}>
          Send a message to start the conversation.
        </div>
      );
  }
}
