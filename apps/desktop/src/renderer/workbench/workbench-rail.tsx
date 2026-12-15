import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useModelsFeed, useTurnsFeed } from "@nyte-ai/sdk/react";
import type { IdChat } from "@nyte-ai/sdk/server";
import {
  basename,
  chatContext,
  CONTEXT_WARNING_PERCENT,
  contextPercent,
  formatTokens,
} from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { ChangeStats } from "../shared/change-stats.tsx";
import { branchReadout, changesRepository, vcsRequestForScope } from "./change-scopes.ts";
import type { BranchReadout, ChangesRepository } from "./change-scopes.ts";
import { changeTotals, workingRows } from "./changes-model.ts";
import { useChangesViewOptions } from "./changes-view-options.ts";
import { launch, openChanges } from "./commands.ts";
import { useRead, useVcsChanges, useVcsSnapshot } from "./git.ts";
import type { GitStatus } from "./git.ts";
import { LAUNCH_KINDS, WORKBENCH_KINDS } from "./model.ts";
import type { WorkbenchChangesScope, WorkbenchViewKey } from "./model.ts";
import {
  changesSummary,
  chatSpend,
  spendBreakdown,
  spendLabel,
  toggleRailCompact,
  useRailCompact,
} from "./rail-model.ts";
import type { ChatSpend } from "./rail-model.ts";
import { workbenchStyles } from "./workbench.stylex.ts";

const UNCOMMITTED: WorkbenchChangesScope = { kind: "uncommitted" };

function StatusRow({
  icon,
  label,
  detail,
  quiet = false,
  actions,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly detail?: string;
  readonly quiet?: boolean;
  readonly actions?: ReactNode;
}): ReactElement {
  return (
    <Row xstyle={[text.base, workbenchStyles.railRow, !quiet && workbenchStyles.railValue]}>
      <Row.Leading>
        <Icon name={icon} size="sm" />
      </Row.Leading>
      <Row.Label xstyle={workbenchStyles.railLabel}>{label}</Row.Label>
      {detail !== undefined && <span {...props(workbenchStyles.railDetail)}>{detail}</span>}
      {actions !== undefined && (
        <Row.Actions xstyle={workbenchStyles.railActions}>{actions}</Row.Actions>
      )}
    </Row>
  );
}

function CostRow({
  spend,
  actions,
}: {
  readonly spend: ChatSpend | undefined;
  readonly actions: ReactNode;
}): ReactElement {
  if (spend === undefined || spend.tokens === 0) {
    return <StatusRow icon="speed-low" label="No usage yet" quiet actions={actions} />;
  }

  return (
    <Tooltip>
      <Row
        interactive
        xstyle={[
          text.base,
          workbenchStyles.railRow,
          workbenchStyles.railRowInteractive,
          workbenchStyles.railValue,
        ]}
      >
        <Row.Primary render={<TooltipTrigger />}>
          <Row.Leading>
            <Icon name="speed-low" size="sm" />
          </Row.Leading>
          <Row.Label xstyle={workbenchStyles.railLabel}>{spendLabel(spend)}</Row.Label>
        </Row.Primary>
        <Row.Actions xstyle={workbenchStyles.railActions}>{actions}</Row.Actions>
      </Row>
      <TooltipContent side="left" align="start">
        {spendBreakdown(spend)}
      </TooltipContent>
    </Tooltip>
  );
}

function ChatStatusRows({
  connection,
  chat,
  actions,
}: {
  readonly connection: Connection;
  readonly chat: IdChat;
  readonly actions: ReactNode;
}): ReactElement {
  const turns = useTurnsFeed(connection, chat);
  const models = useModelsFeed(connection);
  const snapshot = turns.status === "ready" ? turns.data : undefined;
  const started = snapshot !== undefined && snapshot.chat.parent === undefined;
  const latest = snapshot?.runs.at(-1);

  const listed = useRead(
    started ? JSON.stringify([latest?.id, latest?.usage, latest?.ended_at]) : undefined,
    async () => connection.call("usage.list", {}),
  );

  const spend = started
    ? listed.data &&
      chatSpend(
        listed.data.entries.filter((entry) => entry.chat === chat).map((entry) => entry.usage),
      )
    : snapshot && chatSpend(snapshot.runs.map((run) => run.usage));

  const context = chatContext(
    snapshot?.chat.context,
    snapshot?.chat.model,
    models.status === "ready" ? models.data : undefined,
  );

  const percent = context === undefined ? undefined : contextPercent(context);

  return (
    <>
      <CostRow spend={spend} actions={actions} />
      {context !== undefined && percent !== undefined && (
        <div {...props(percent >= CONTEXT_WARNING_PERCENT && intent.warning)}>
          <StatusRow
            icon="ruler"
            label={`${String(percent)}% used`}
            detail={`${formatTokens(context.tokens)} / ${formatTokens(context.window)}`}
          />
        </div>
      )}
    </>
  );
}

function BranchRow({
  readout,
  actions,
}: {
  readonly readout: BranchReadout;
  readonly actions?: ReactNode;
}): ReactElement {
  const detached = readout.kind === "detached";

  const drift =
    readout.kind === "attached"
      ? [
          readout.ahead > 0 ? `↑${String(readout.ahead)}` : "",
          readout.behind > 0 ? `↓${String(readout.behind)}` : "",
        ]
          .filter((part) => part !== "")
          .join(" ")
      : "";

  return (
    <StatusRow
      icon="git-branch"
      label={detached ? "Detached" : readout.label}
      detail={
        detached
          ? readout.label
          : readout.kind === "unborn"
            ? "No commits"
            : drift === ""
              ? undefined
              : drift
      }
      quiet={detached}
      actions={actions}
    />
  );
}

function ChangesRow({
  connection,
  folder,
  status,
  repository,
}: {
  readonly connection: Connection;
  readonly folder: WorkbenchViewKey;
  readonly status: GitStatus;
  readonly repository: ChangesRepository;
}): ReactElement {
  const options = useChangesViewOptions(repository.root);
  const rows = workingRows(status, UNCOMMITTED);

  const manifest = useVcsChanges(
    connection,
    folder,
    vcsRequestForScope(UNCOMMITTED, status),
    options.ignoreWhitespace,
    repository.revision,
    rows.length > 0,
  );

  const summary = changesSummary(changeTotals(rows, manifest.data));

  return (
    <RailRow
      icon="diff"
      label={summary.label}
      value={summary.changed}
      onClick={() => openChanges(folder, UNCOMMITTED, null)}
    >
      <ChangeStats added={summary.added} removed={summary.removed} />
    </RailRow>
  );
}

function RailRow({
  icon,
  label,
  value = false,
  onClick,
  children,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly value?: boolean;
  readonly onClick: () => void;
  readonly children?: ReactNode;
}): ReactElement {
  return (
    <Row
      interactive
      xstyle={[
        text.base,
        workbenchStyles.railRow,
        workbenchStyles.railRowInteractive,
        value && workbenchStyles.railValue,
      ]}
    >
      <Row.Primary onClick={onClick}>
        <Row.Leading>
          <Icon name={icon} size="sm" />
        </Row.Leading>
        <Row.Label xstyle={workbenchStyles.railLabel}>{label}</Row.Label>
        {children}
      </Row.Primary>
    </Row>
  );
}

function DoubleChevron({ back = false }: { readonly back?: boolean }): ReactElement {
  return (
    <span {...props(workbenchStyles.doubleChevron, back && workbenchStyles.doubleChevronBack)}>
      <Icon name="chevron-right" size="2xs" />
      <span {...props(workbenchStyles.doubleChevronTrail)}>
        <Icon name="chevron-right" size="2xs" />
      </span>
    </span>
  );
}

function Rail({
  connection,
  folder,
  chat,
}: {
  readonly connection: Connection;
  readonly folder: WorkbenchViewKey;
  readonly chat: IdChat | undefined;
}): ReactElement {
  const status = useVcsSnapshot(connection, folder, true).data;
  const repository = changesRepository(status);
  const readout = branchReadout(status);

  const collapse = (
    <Button
      size="sm"
      iconOnly
      aria-label="Collapse workbench"
      xstyle={workbenchStyles.chevronLayout}
      onClick={() => toggleRailCompact(folder)}
    >
      <DoubleChevron />
    </Button>
  );

  return (
    <nav aria-label="Workbench navigation" {...props(workbenchStyles.rail)}>
      {(chat !== undefined || readout !== undefined) && (
        <section {...props(workbenchStyles.railSection)}>
          {chat !== undefined && (
            <ChatStatusRows key={chat} connection={connection} chat={chat} actions={collapse} />
          )}
          {readout !== undefined && (
            <BranchRow readout={readout} actions={chat === undefined ? collapse : undefined} />
          )}
          {status !== undefined && repository !== undefined && (
            <ChangesRow
              connection={connection}
              folder={folder}
              status={status}
              repository={repository}
            />
          )}
        </section>
      )}

      <section {...props(workbenchStyles.railSection)}>
        <div {...props(workbenchStyles.railHeading)}>
          <span {...props(workbenchStyles.railHeadingText)}>{`On ${basename(folder)}`}</span>
          {chat === undefined && readout === undefined && collapse}
        </div>
        {LAUNCH_KINDS.filter((kind) => kind !== "changes" || repository === undefined).map(
          (kind) => (
            <RailRow
              key={kind}
              icon={WORKBENCH_KINDS[kind].icon}
              label={WORKBENCH_KINDS[kind].label}
              onClick={() => launch(folder, kind)}
            />
          ),
        )}
      </section>
    </nav>
  );
}

function CompactRail({ folder }: { readonly folder: WorkbenchViewKey }): ReactElement {
  return (
    <nav aria-label="Workbench navigation" {...props(workbenchStyles.iconRail)}>
      <Button iconOnly aria-label="Expand workbench" onClick={() => toggleRailCompact(folder)}>
        <DoubleChevron back />
      </Button>
      <span aria-hidden="true" {...props(workbenchStyles.iconRailDivider)} />
      {LAUNCH_KINDS.map((kind) => (
        <Button
          iconOnly
          key={kind}
          icon={WORKBENCH_KINDS[kind].icon}
          aria-label={`Open ${WORKBENCH_KINDS[kind].label}`}
          onClick={() => launch(folder, kind)}
        />
      ))}
    </nav>
  );
}

/**
 * What the open panel shows while its folder has no tab, the old workbench's launcher: a row per
 * thing to open.
 */
export function WorkbenchLauncher({ folder }: { readonly folder: WorkbenchViewKey }): ReactElement {
  return (
    <nav aria-label="Open in workbench" {...props(workbenchStyles.launcher)}>
      {LAUNCH_KINDS.map((kind) => (
        <RailRow
          key={kind}
          icon={WORKBENCH_KINDS[kind].icon}
          label={WORKBENCH_KINDS[kind].label}
          onClick={() => launch(folder, kind)}
        />
      ))}
    </nav>
  );
}

/**
 * What the workbench shows while its panel is closed, the old `shell/workbench-rail.tsx`: the
 * chat's cost and context, the branch, the changes, and a row per thing to open. Collapsed, or
 * `narrow`, it is the icon rail. The old rail's Open Tabs is not ported; the panel's header lists
 * the tabs while it is open.
 *
 * The context is the composer meter's: `turns.watch` against the model's window. The cost of a
 * chat the owner started is what `usage.list` counts toward it, its subagents and side chats
 * included, read again as each run ends, since `turns.watch` holds only the latest page of runs. A
 * subagent's run counts toward the chat that started it, so its own rail adds up the runs it shows.
 */
export function WorkbenchRail({
  connection,
  folder,
  chat,
  narrow,
}: {
  readonly connection: Connection;
  readonly folder: WorkbenchViewKey;
  /** The chat on screen, whose cost and context the rail shows. */
  readonly chat: IdChat | undefined;
  /** There is no room for the rail's rows beside the chat. */
  readonly narrow: boolean;
}): ReactElement {
  const compact = useRailCompact(folder) || narrow;

  return (
    <section
      aria-label="Workbench"
      {...props(
        workbenchStyles.panel,
        compact ? workbenchStyles.railHostCompact : workbenchStyles.railHost,
      )}
    >
      {compact ? (
        <CompactRail folder={folder} />
      ) : (
        <Rail connection={connection} folder={folder} chat={chat} />
      )}
    </section>
  );
}
