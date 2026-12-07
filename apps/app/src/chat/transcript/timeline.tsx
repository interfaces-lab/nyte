import type { SessionId, UserContent } from "@nyte-ai/sdk";
import type { ChatView } from "../../data/chat-store.ts";
// oxlint-disable-next-line import/no-duplicates -- the hand-memo import stays on its own line so its suppression covers only that import
import { useState } from "react";
// oxlint-disable-next-line no-restricted-imports -- TranscriptContent's uncompiled virtualizer calls renderRow on every scroll update, so each row needs its own memo boundary
import { memo } from "react";
import type { ReactElement, ReactNode } from "react";
import type { UserMessage } from "@nyte-ai/plugin/client/presentation";
import { preferences, useSetting } from "../../preferences/index.ts";
import type { ToolCallDensity } from "../../preferences/index.ts";
import { useWatchSelect } from "../../data/watch-store.ts";
import type { WatchStore } from "../../data/watch-store.ts";
import { Button } from "@nyte-ai/ui/button";
import { Loader } from "@nyte-ai/ui/loader";
import { MarkerContent, MarkerIcon } from "@nyte-ai/ui/marker";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { TranscriptSkeleton } from "./transcript-skeleton.tsx";
import { LiveTurn } from "./live-turn.tsx";
import { TranscriptContent, useTranscriptControls, useTranscriptScope } from "./transcript.tsx";
import { StatusMarker } from "./row-surfaces.tsx";
import { ChangesFooter } from "./changes-footer.tsx";
import { TurnItemView } from "./turn-view.tsx";
import type { BranchModelChoice, BranchModelPicker } from "./turn-view.tsx";
import { estimateRowSize, withDivider } from "./transcript-rows.ts";
import type { TranscriptProjector } from "./transcript-rows.ts";
import { changesRowView, shownRow } from "./transcript-row-views.ts";
import { firstUnread, observeVisit } from "./transcript-unread.ts";
import { dividerStyles } from "./transcript.stylex.ts";
import { countWork, useCommitCount } from "../../lib/work-counts.ts";
import { useChatWindow } from "../../window/index.ts";

type EditUserMessage = (
  message: UserMessage,
  content: UserContent,
  choice: BranchModelChoice,
) => Promise<void>;

interface RowContext {
  readonly store: WatchStore<ChatView>;
  readonly projector: TranscriptProjector;
  readonly navigating: boolean;
  readonly density: ToolCallDensity;
  readonly cwd: string | undefined;
  readonly branchModel: BranchModelPicker;
  readonly onEditUser: EditUserMessage;
  readonly onRetry: () => void;
}

function EarlierSteps(): ReactElement {
  const scope = useTranscriptScope();
  const controls = useTranscriptControls();
  const loadable = scope?.loadEarlier !== undefined;

  return (
    <StatusMarker role="status">
      {!loadable || scope.historyStalled ? (
        <Button variant="ghost" disabled={!loadable} onClick={() => controls.history()}>
          Show Earlier Steps
        </Button>
      ) : (
        <>
          <MarkerIcon>
            <Loader />
          </MarkerIcon>
          <MarkerContent>Loading Earlier Steps</MarkerContent>
        </>
      )}
    </StatusMarker>
  );
}

const TranscriptRowView = memo(function TranscriptRowView({
  rowKey,
  store,
  projector,
  navigating,
  density,
  cwd,
  branchModel,
  onEditUser,
  onRetry,
}: RowContext & { readonly rowKey: string }): ReactElement | null {
  useCommitCount("render:transcript-row");

  const selected = useWatchSelect(store, (state) => {
    countWork("select:row");

    return projector.row(state, rowKey);
  });

  if (selected === undefined) return null;
  const row = shownRow(selected, navigating);

  switch (row.kind) {
    case "skeleton":
      return <TranscriptSkeleton />;
    case "error":
      return (
        <StatusMarker role="alert" variant="destructive">
          Couldn&rsquo;t load this chat.{" "}
          <Button variant="ghost" onClick={() => onRetry()}>
            Try Again
          </Button>
        </StatusMarker>
      );
    case "part":
    case "step":
    case "agents":
    case "response":
    case "failure":
      return (
        <TurnItemView
          row={row}
          density={density}
          cwd={cwd}
          onEditUser={onEditUser}
          branchModel={branchModel}
        />
      );
    case "earlier":
      return <EarlierSteps />;
    case "changes": {
      const changes = changesRowView(row);

      return changes === null ? null : <ChangesFooter view={changes} />;
    }

    case "prompt":
      return <TurnItemView row={row} density={density} cwd={cwd} />;

    case "retry":
      return (
        <StatusMarker role="status" variant="retrying" title={row.message}>
          Retrying…
        </StatusMarker>
      );
    case "live":
      return <LiveTurn live={row} />;
    default: {
      const _exhaustive: never = row;

      return _exhaustive;
    }
  }
});

export function Timeline({
  sessionId,
  store,
  projector,
  ready,
  navigating,
  cwd,
  branchModel,
  onEditUser,
  onRetry,
}: Omit<RowContext, "density"> & {
  readonly sessionId: SessionId;
  readonly ready: boolean;
}): ReactElement {
  const density = useSetting(preferences.toolCalls);
  const uiFontSize = useSetting(preferences.uiFontSize);
  const projected = useWatchSelect(store, projector.rows);
  const replies = useWatchSelect(store, projector.replies);
  const seenThrough = useWatchSelect(store, (state) => state.value?.seenThrough);
  const [visit, setVisit] = useState<number | null>();
  const shown = useChatWindow((snapshot) => snapshot.shown.has(sessionId));
  const looking = useChatWindow((snapshot) => snapshot.looking.has(sessionId));

  const opened = !shown ? undefined : visit === undefined ? seenThrough : visit;

  const observed = opened === undefined ? undefined : observeVisit(opened, looking, replies);

  if (observed !== visit) setVisit(observed);
  const rows = withDivider(projected, firstUnread(observed, replies));

  const estimateSize = (index: number): number => {
    const row = rows[index];

    if (row === undefined) return 0;

    return estimateRowSize(
      "kind" in row ? row : projector.row(store.getState(), row.key),
      density,
      uiFontSize,
    );
  };

  const renderRow = (index: number): ReactNode => {
    const row = rows[index];

    if (row === undefined) return null;

    if ("kind" in row) {
      return (
        <div data-unread-divider {...props(text.sm, dividerStyles.root)}>
          <span aria-hidden {...props(dividerStyles.rule)} />
          <span {...props(dividerStyles.label)}>
            New<span {...props(srOnly)}> messages below</span>
          </span>
          <span aria-hidden {...props(dividerStyles.rule)} />
        </div>
      );
    }

    return (
      <TranscriptRowView
        rowKey={row.key}
        store={store}
        projector={projector}
        navigating={navigating}
        density={density}
        cwd={cwd}
        branchModel={branchModel}
        onEditUser={onEditUser}
        onRetry={onRetry}
      />
    );
  };

  return (
    <TranscriptContent
      rows={rows}
      ready={ready}
      estimateSize={estimateSize}
      renderRow={renderRow}
    />
  );
}
