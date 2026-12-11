import { props } from "@stylexjs/stylex";
import { useEffectEvent, useId, useLayoutEffect, useRef, useState } from "react";
import type { ReactElement, ReactNode, RefObject } from "react";
import { flushSync } from "react-dom";
import type {
  ChatsEntry,
  ChatsLive,
  ChatsRunView,
  ChatsStep,
  ChatsTurn,
  IdChat,
  IdEntry,
} from "@nyte-ai/sdk/server";
import { BubbleContent } from "@nyte-ai/ui/bubble";
import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Icon } from "@nyte-ai/ui/icon";
import { Message } from "@nyte-ai/ui/message";
import { Row } from "@nyte-ai/ui/row";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { disclosureStyles } from "../components/disclosure.stylex.ts";
import { MorphText } from "../components/morph-text.tsx";
import type { FeedRegistry } from "../feeds/connection.ts";
import { toWorkSnapshot, useWorkFeed } from "../feeds/use-feed.ts";
import type { WorkSnapshot } from "../feeds/types.ts";
import { Prose } from "../markdown/prose.tsx";
import { conversation } from "../theme/schema.stylex.ts";
import { liveTurnStyles } from "./live-turn.tsx";
import { AttachmentImage, UserMessageText, entryImageAttachments } from "./message-content.tsx";
import type { AttachmentImageItem } from "./message-content.tsx";
import {
  QUESTION_TOOL,
  entrySpokenText,
  failureNoticeFromRun,
  userDisplayText,
} from "./presentation.ts";
import type { ToolCallDensity } from "./presentation.ts";
import { ReplyView } from "./reply-view.tsx";
import { StatusMarker } from "./row-surfaces.tsx";
import { stepItemsFromWork } from "./step-entries.ts";
import type { StepItem, StepToolData } from "./step-entries.ts";
import { stepGroupFacts, stepGroupSummaryFromTurn } from "./step-group-presentation.ts";
import { StepEntryView, StepGroupFactsView } from "./step-group.tsx";
import { QuestionCallView } from "./tools/question-call.tsx";
import { SubagentGroupView, SubagentReportLine } from "./tools/subagent-call.tsx";
import { useTranscriptControls, useTranscriptScope } from "./transcript-context.tsx";
import { RecoveryAction } from "./turn-recovery.tsx";
import {
  USER_MESSAGE_PREVIEW_LINES,
  bubbleStyles,
  messageStyles,
  turnStyles,
} from "./turn.stylex.ts";
import { beginEdit, decideSave, dismissible, nextEdit } from "./user-edit.ts";
import type { UserEditEvent, UserEditState } from "./user-edit.ts";

function UserMessagePreview({
  expandable,
  children,
}: {
  readonly expandable: boolean;
  readonly children: ReactNode;
}): ReactElement {
  const id = useId();
  const contentRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  const [expanded, setExpanded] = useState(false);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- measures the message before paint for the expand control
  useLayoutEffect(() => {
    const content = contentRef.current;

    if (content === null || typeof ResizeObserver === "undefined") return undefined;

    const observer = new ResizeObserver(() => {
      const lineHeight = Number.parseFloat(getComputedStyle(content).lineHeight);

      if (!Number.isFinite(lineHeight) || lineHeight <= 0) return;
      flushSync(() =>
        setOverflowing(content.scrollHeight > lineHeight * USER_MESSAGE_PREVIEW_LINES),
      );
    });

    observer.observe(content);

    return () => observer.disconnect();
  }, []);

  return (
    <>
      <div
        id={id}
        {...props(
          turnStyles.userPreview,
          !expanded && turnStyles.userPreviewCollapsed,
          !expanded && overflowing && turnStyles.userPreviewFade,
        )}
      >
        <div ref={contentRef}>{children}</div>
      </div>
      {expandable && overflowing && (
        <Button
          variant="ghost"
          tone="neutral"
          size="xs"
          data-slot={expanded ? undefined : "row-primary"}
          aria-controls={id}
          aria-expanded={expanded}
          xstyle={turnStyles.userPreviewToggle}
          onClick={() => setExpanded((current) => !current)}
        >
          <MorphText text={expanded ? "Show Less" : "Show More"} />
        </Button>
      )}
    </>
  );
}

function DismissOnOutsideClick({
  rowRef,
  onDismiss,
}: {
  readonly rowRef: RefObject<HTMLDivElement | null>;
  readonly onDismiss: () => void;
}): null {
  const dismiss = useEffectEvent(onDismiss);

  useMountEffect(() => {
    const row = rowRef.current;

    if (row === null) return;

    let pressStartedInPopup = false;

    const press = (event: PointerEvent): void => {
      pressStartedInPopup = insidePopup(event.target);
    };

    const listener = (event: MouseEvent): void => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        pressStartedInPopup ||
        insidePopup(event.target) ||
        event.composedPath().includes(row)
      ) {
        return;
      }
      dismiss();
    };

    row.ownerDocument.addEventListener("pointerdown", press, true);
    row.ownerDocument.addEventListener("click", listener);

    return () => {
      row.ownerDocument.removeEventListener("pointerdown", press, true);
      row.ownerDocument.removeEventListener("click", listener);
    };
  });

  return null;
}

function insidePopup(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest('[role="menu"], [role="listbox"], [role="dialog"], [data-base-ui-inert]') !==
      null
  );
}

export interface UserMessageViewProps {
  readonly text: string;
  readonly images?: readonly AttachmentImageItem[];
  readonly pending?: boolean;
  readonly clipped?: boolean;
  readonly expanding?: boolean;
  readonly onExpand?: () => void;
  readonly branch?: { readonly index: number; readonly count: number };
  readonly onSwitchBranch?: (direction: -1 | 1) => void;
  readonly onEdit?: (text: string) => Promise<void>;
}

export function UserMessageView({
  text: original,
  images = [],
  pending = false,
  clipped = false,
  expanding = false,
  onExpand,
  branch,
  onSwitchBranch,
  onEdit,
}: UserMessageViewProps): ReactElement {
  const [edit, setEdit] = useState<UserEditState | undefined>();
  const rowRef = useRef<HTMLDivElement>(null);
  const editButtonRef = useRef<HTMLButtonElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const transcript = useTranscriptControls();

  const canDismissEdit = edit !== undefined && dismissible(edit, original);

  const keepWhileEditing = (element: HTMLDivElement | null): (() => void) | undefined =>
    element === null ? undefined : transcript.keep(element);

  const begin = (): void => {
    if (rowRef.current !== null) transcript.hold(rowRef.current);
    flushSync(() => setEdit(beginEdit(original)));
    textareaRef.current?.focus({ preventScroll: true });
  };

  const cancel = (): void => {
    flushSync(() => setEdit(undefined));
    editButtonRef.current?.focus({ preventScroll: true });
  };

  const patchEdit = (event: UserEditEvent): void => {
    setEdit((current) => (current === undefined ? current : nextEdit(current, event)));
  };

  const save = async (): Promise<void> => {
    if (edit === undefined || onEdit === undefined) return;
    const decision = decideSave(edit);

    if (decision.kind === "busy") return;
    setEdit(decision.edit);

    if (decision.kind === "empty") return;
    const messages = rowRef.current?.closest<HTMLElement>('[role="region"]');

    try {
      await onEdit(decision.text);
      setEdit(undefined);
      messages?.focus({ preventScroll: true });
    } catch (cause: unknown) {
      patchEdit({
        kind: "failed",
        error: cause instanceof Error ? cause.message : String(cause),
      });
    }
  };

  return (
    <div
      ref={rowRef}
      data-sticky-user-message
      title={pending ? "Lands at the next response" : undefined}
      {...props(turnStyles.userRow, pending && turnStyles.userPending)}
    >
      <Message align="end" {...props(messageStyles.end)}>
        {edit === undefined ? (
          <BubbleContent
            data-testid="turn-user"
            render={<Row variant="bare" xstyle={bubbleStyles.default} />}
          >
            {images.length > 0 && (
              <div {...props(turnStyles.userImages)}>
                {images.map((item) => (
                  <AttachmentImage key={item.path} file={item} />
                ))}
              </div>
            )}
            {original !== "" && (
              <UserMessagePreview expandable={onEdit === undefined}>
                <UserMessageText text={original} />
              </UserMessagePreview>
            )}
            {clipped && onExpand !== undefined && (
              <Button
                variant="ghost"
                size="xs"
                loading={expanding}
                xstyle={turnStyles.clippedAction}
                onClick={(event) => {
                  event.stopPropagation();
                  onExpand();
                }}
              >
                Show Full Message
              </Button>
            )}
            {onEdit !== undefined && (
              <Row.Primary
                ref={editButtonRef}
                aria-keyshortcuts="F2"
                aria-description={original === "" ? undefined : userDisplayText(original)}
                xstyle={srOnly}
                onClick={begin}
                onKeyDown={(event) => {
                  if (event.key !== "F2") return;
                  event.preventDefault();
                  begin();
                }}
              >
                Edit Message
              </Row.Primary>
            )}
          </BubbleContent>
        ) : (
          <div
            ref={keepWhileEditing}
            aria-busy={edit.saving || undefined}
            {...props(turnStyles.userEdit)}
          >
            {canDismissEdit && (
              <DismissOnOutsideClick rowRef={rowRef} onDismiss={() => setEdit(undefined)} />
            )}
            {edit.error !== undefined && (
              <Tooltip>
                <TooltipTrigger
                  render={
                    <span
                      role="alert"
                      {...props(intent.danger, truncate, turnStyles.userEditError)}
                    >
                      {edit.error}
                    </span>
                  }
                />
                <TooltipContent>{edit.error}</TooltipContent>
              </Tooltip>
            )}
            <div {...props(turnStyles.userEditFrame)}>
              <textarea
                ref={textareaRef}
                aria-label="Edit message"
                value={edit.text}
                disabled={edit.saving}
                rows={Math.min(8, Math.max(2, edit.text.split("\n").length))}
                {...props(turnStyles.userEditTextarea)}
                onChange={(event) => {
                  if (rowRef.current !== null) transcript.reveal(rowRef.current);
                  patchEdit({ kind: "text", text: event.target.value });
                }}
                onKeyDown={(event) => {
                  if (event.key === "Escape") {
                    event.preventDefault();
                    cancel();
                  } else if (event.key === "Enter" && !event.shiftKey) {
                    event.preventDefault();
                    void save();
                  }
                }}
              />
              <div {...props(turnStyles.userEditActions)}>
                <Button variant="ghost" size="xs" disabled={edit.saving} onClick={cancel}>
                  Cancel
                </Button>
                <Button variant="solid" size="xs" loading={edit.saving} onClick={() => void save()}>
                  Save
                </Button>
              </div>
            </div>
          </div>
        )}
      </Message>
      {branch !== undefined && branch.count > 1 && (
        <div {...props(turnStyles.userMetaRow)}>
          <div
            role="group"
            aria-label="Message branches"
            {...props(text.xs, turnStyles.branchSwitcher)}
          >
            <Button
              variant="ghost"
              size="2xs"
              iconOnly
              aria-label="Previous branch"
              disabled={onSwitchBranch === undefined || branch.index <= 1}
              onClick={() => onSwitchBranch?.(-1)}
            >
              <span {...props(turnStyles.chevronPrev)}>
                <Icon name="chevron-right" size="2xs" />
              </span>
            </Button>
            <span>
              {branch.index} / {branch.count}
            </span>
            <Button
              variant="ghost"
              size="2xs"
              iconOnly
              icon="chevron-right"
              aria-label="Next branch"
              disabled={onSwitchBranch === undefined || branch.index >= branch.count}
              onClick={() => onSwitchBranch?.(1)}
            />
          </div>
        </div>
      )}
    </div>
  );
}

export function HistoryDisclosure({
  label,
  children,
}: {
  readonly label: ReactNode;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Collapsible.Root xstyle={disclosureStyles.root}>
      <Collapsible.Trigger xstyle={disclosureStyles.toggle}>
        {label}
        <Collapsible.Chevron />
      </Collapsible.Trigger>
      <Collapsible.Panel xstyle={disclosureStyles.body}>{children}</Collapsible.Panel>
    </Collapsible.Root>
  );
}

type WorkSlot =
  | {
      readonly kind: "steps";
      readonly key: string;
      readonly items: StepItem[];
      readonly added: number;
      readonly removed: number;
    }
  | { readonly kind: "agents"; readonly key: string; readonly tools: StepToolData[] }
  | { readonly kind: "question"; readonly key: string; readonly tool: StepToolData }
  | { readonly kind: "compaction"; readonly key: string; readonly summary: string }
  | { readonly kind: "text"; readonly key: string; readonly markdown: string };

function groupWorkSlots(
  steps: readonly ChatsStep[],
  live: ChatsLive | undefined,
  entriesById: ReadonlyMap<IdEntry, ChatsEntry> | undefined,
  run: ChatsRunView | undefined,
  answerId: IdEntry | undefined,
): readonly WorkSlot[] {
  const slots: WorkSlot[] = [];
  const stepItems = stepItemsFromWork(steps, {
    entriesById,
    runStatus: run?.status,
    live,
  });

  const itemByKey = new Map<string, StepItem>();
  for (const item of stepItems) itemByKey.set(item.key, item);

  let openSteps: Extract<WorkSlot, { readonly kind: "steps" }> | undefined;
  let openAgents: Extract<WorkSlot, { readonly kind: "agents" }> | undefined;

  const pushStepItem = (item: StepItem, added: number, removed: number): void => {
    openAgents = undefined;

    if (openSteps !== undefined) {
      openSteps.items.push(item);
      openSteps = {
        ...openSteps,
        added: openSteps.added + added,
        removed: openSteps.removed + removed,
      };
      slots[slots.length - 1] = openSteps;
    } else {
      openSteps = { kind: "steps", key: item.key, items: [item], added, removed };
      slots.push(openSteps);
    }
  };

  for (const step of steps) {
    if (step.kind === "compaction") {
      openSteps = undefined;
      openAgents = undefined;
      slots.push({ kind: "compaction", key: step.key, summary: step.text ?? "" });
      continue;
    }

    if (step.kind === "text") {
      if (step.entry === answerId) continue;
      if ((step.text ?? "").trim() === "") continue;
      openSteps = undefined;
      openAgents = undefined;
      slots.push({ kind: "text", key: step.key, markdown: step.text ?? "" });
      continue;
    }

    const item = itemByKey.get(step.key);

    if (item === undefined) continue;

    if (item.kind === "tool") {
      const { toolClass } = item.tool;

      if (toolClass.kind === "delegate") {
        if (toolClass.role === "await") continue;

        if (toolClass.role === "task" || toolClass.role === "create") {
          openSteps = undefined;

          if (openAgents !== undefined) {
            openAgents.tools.push(item.tool);
          } else {
            openAgents = { kind: "agents", key: item.key, tools: [item.tool] };
            slots.push(openAgents);
          }
          continue;
        }
      }

      if (step.name === QUESTION_TOOL || step.tool?.kind === "ask") {
        openSteps = undefined;
        openAgents = undefined;
        slots.push({ kind: "question", key: item.key, tool: item.tool });
        continue;
      }

      const added = (step.edits ?? []).reduce((sum, edit) => sum + edit.added, 0);
      const removed = (step.edits ?? []).reduce((sum, edit) => sum + edit.removed, 0);
      pushStepItem(item, added, removed);
      continue;
    }

    pushStepItem(item, 0, 0);
  }

  for (const item of stepItems) {
    if (item.kind === "thinking" && item.streaming) {
      pushStepItem(item, 0, 0);
    }
  }

  return slots;
}

function LiveTurnWorkSubscriber({
  registry,
  chatId,
  turnId,
  onData,
}: {
  readonly registry: FeedRegistry;
  readonly chatId: IdChat;
  readonly turnId: IdEntry;
  readonly onData: (snapshot: WorkSnapshot | undefined) => void;
}): null {
  const feed = useWorkFeed(registry, chatId, turnId);
  const report = useEffectEvent(onData);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- synchronizes active turn work snapshot into parent turn view
  useLayoutEffect(() => {
    report(feed.data);
  }, [feed.data]);

  return null;
}

export function TurnWorkView({
  turn,
  run,
  running,
  live,
  cwd,
  density,
}: {
  readonly turn: ChatsTurn;
  readonly run: ChatsRunView | undefined;
  readonly running: boolean;
  readonly live: ChatsLive | undefined;
  readonly cwd: string | undefined;
  readonly density: ToolCallDensity;
}): ReactElement | null {
  const scope = useTranscriptScope();
  const fixtureWork = scope?.workByTurn?.get(turn.id);
  const [liveWork, setLiveWork] = useState<WorkSnapshot | undefined>(undefined);
  const [fetchedWork, setFetchedWork] = useState<WorkSnapshot | undefined>(undefined);
  const [loadingWork, setLoadingWork] = useState(false);

  const work = fixtureWork ?? (running ? liveWork : fetchedWork);
  const needsLiveFeed = fixtureWork === undefined && running && scope?.registry !== undefined;

  const hasWork =
    work !== undefined
      ? work.steps.length > 0 ||
        (work.live?.items.some((i) => i.kind === "thinking" || i.kind === "tool") ?? false)
      : (turn.work.steps ?? 0) > 0 ||
        (turn.work.calls ?? 0) > 0 ||
        turn.work.compacted === true ||
        (live?.items.some((i) => i.kind === "thinking" || i.kind === "tool") ?? false);

  const loadWork = (): void => {
    if (work !== undefined || loadingWork || scope?.registry === undefined) return;
    setLoadingWork(true);
    void scope.registry.connection
      .call("work.list", { chat: scope.chatId, turn: turn.id })
      .then((result) => {
        setFetchedWork(toWorkSnapshot(result));
      })
      .catch(() => undefined)
      .finally(() => setLoadingWork(false));
  };

  if (!hasWork && !needsLiveFeed) return null;

  const durationMs =
    run?.ended_at !== undefined
      ? Math.max(0, Date.parse(run.ended_at) - Date.parse(run.created_at))
      : 0;

  if (work === undefined) {
    const summaryFacts = stepGroupSummaryFromTurn(turn, running, durationMs);

    return (
      <>
        {needsLiveFeed && scope?.registry !== undefined && (
          <LiveTurnWorkSubscriber
            registry={scope.registry}
            chatId={scope.chatId}
            turnId={turn.id}
            onData={setLiveWork}
          />
        )}
        {turn.work.compacted === true && (turn.work.calls ?? 0) === 0 && (
          <HistoryDisclosure label="Chat context summarized">
            <Prose markdown="" />
          </HistoryDisclosure>
        )}
        {summaryFacts.hasContent && (
          <StepGroupFactsView
            facts={summaryFacts}
            cwd={cwd}
            added={0}
            removed={0}
            running={running}
            density={density}
            loading={loadingWork}
            onExpand={loadWork}
          />
        )}
      </>
    );
  }

  const effectiveLive = work.live ?? live;
  const slots = groupWorkSlots(work.steps, effectiveLive, scope?.entriesById, run, turn.answer?.id);

  if (slots.length === 0 && !needsLiveFeed) return null;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: conversation.rowGap }}>
      {needsLiveFeed && scope?.registry !== undefined && (
        <LiveTurnWorkSubscriber
          registry={scope.registry}
          chatId={scope.chatId}
          turnId={turn.id}
          onData={setLiveWork}
        />
      )}
      {slots.map((slot) => {
        switch (slot.kind) {
          case "compaction":
            return slot.summary === "" ? null : (
              <HistoryDisclosure key={slot.key} label="Chat context summarized">
                <Prose markdown={slot.summary} />
              </HistoryDisclosure>
            );
          case "text":
            return <Prose key={slot.key} markdown={slot.markdown} />;
          case "agents":
            return <SubagentGroupView key={slot.key} tools={slot.tools} />;
          case "question":
            return (
              <QuestionCallView
                key={slot.key}
                tool={slot.tool}
                toolClass={
                  slot.tool.toolClass.kind === "custom"
                    ? slot.tool.toolClass
                    : { kind: "custom", label: slot.tool.step.label ?? "Question" }
                }
                cwd={cwd}
              />
            );
          case "steps": {
            const facts = stepGroupFacts(slot.items, running, durationMs);
            const only = facts.entries[0];

            if (
              !running &&
              facts.entries.length === 1 &&
              only !== undefined &&
              only.kind !== "thinking"
            ) {
              return (
                <StepEntryView
                  key={slot.key}
                  entry={only}
                  cwd={cwd}
                  density={density}
                  thinkingOnly={false}
                  titled={false}
                  live={false}
                />
              );
            }

            return (
              <StepGroupFactsView
                key={slot.key}
                facts={facts}
                cwd={cwd}
                added={slot.added}
                removed={slot.removed}
                running={running}
                density={density}
              />
            );
          }
          default: {
            const _exhaustive: never = slot;

            return _exhaustive;
          }
        }
      })}
    </div>
  );
}

export function TurnFailureView({ run }: { readonly run: ChatsRunView }): ReactElement | null {
  const failure = failureNoticeFromRun(run);

  if (failure === undefined) return null;

  return (
    <StatusMarker
      role={failure.tone === "danger" ? "alert" : "status"}
      variant={failure.tone === "danger" ? "destructive" : "default"}
    >
      {failure.text}
      {failure.recovery !== undefined && (
        <>
          {" "}
          <RecoveryAction recovery={failure.recovery} />
        </>
      )}
    </StatusMarker>
  );
}

export interface TurnPromptViewProps {
  readonly turn: ChatsTurn;
  readonly expandedText?: string;
  readonly expanding?: boolean;
  readonly onExpand?: () => void;
}

export function TurnPromptView({
  turn,
  expandedText,
  expanding = false,
  onExpand,
}: TurnPromptViewProps): ReactElement | null {
  const scope = useTranscriptScope();
  const entry = scope?.entriesById?.get(turn.id);
  const images =
    turn.files
      ?.filter((file) => file.mime.startsWith("image/"))
      .map((file) => ({
        ...file,
        src:
          scope === undefined
            ? undefined
            : `/api/attachments?${new URLSearchParams({ chat: scope.chatId, path: file.path })}`,
      })) ?? (entry === undefined ? [] : entryImageAttachments(entry.message.parts));
  const textContent =
    expandedText ?? (entry !== undefined ? entrySpokenText(entry) : undefined) ?? turn.text ?? "";
  const clipped =
    turn.clipped !== undefined &&
    turn.clipped > 0 &&
    expandedText === undefined &&
    entry === undefined;

  if (turn.from !== undefined) {
    return (
      <div {...props(liveTurnStyles.root)}>
        <SubagentReportLine fromChat={turn.from} title={textContent.split("\n")[0]} />
      </div>
    );
  }

  if (textContent === "" && images.length === 0) return null;

  return (
    <UserMessageView
      text={textContent}
      images={images}
      clipped={clipped}
      expanding={expanding}
      onExpand={onExpand}
      branch={turn.branch}
      onSwitchBranch={
        scope?.onSwitchBranch !== undefined
          ? (direction) => void scope.onSwitchBranch?.(turn.id, direction)
          : undefined
      }
      onEdit={
        !clipped && scope?.onEditTurn !== undefined
          ? (nextText) => scope.onEditTurn?.(turn.id, nextText) ?? Promise.resolve()
          : undefined
      }
    />
  );
}

export interface TurnAnswerViewProps {
  readonly turn: ChatsTurn;
  readonly run: ChatsRunView | undefined;
  readonly latest: boolean;
  readonly liveText?: string;
  readonly expandedText?: string;
  readonly expanding?: boolean;
  readonly onExpand?: () => void;
}

export function TurnAnswerView({
  turn,
  run,
  latest,
  liveText = "",
  expandedText,
  expanding = false,
  onExpand,
}: TurnAnswerViewProps): ReactElement | null {
  const scope = useTranscriptScope();
  const answer = turn.answer;
  const answerEntry = answer === undefined ? undefined : scope?.entriesById?.get(answer.id);

  if (answer !== undefined) {
    const markdown =
      expandedText ??
      (answerEntry !== undefined ? entrySpokenText(answerEntry) : undefined) ??
      answer.text;
    const clipped =
      answer.clipped !== undefined &&
      answer.clipped > 0 &&
      expandedText === undefined &&
      answerEntry === undefined;
    const createdAt =
      answerEntry !== undefined
        ? Date.parse(answerEntry.created_at)
        : Date.parse(answer.created_at ?? run?.ended_at ?? run?.created_at ?? "");
    const workedMs =
      run?.ended_at !== undefined
        ? Math.max(0, Date.parse(run.ended_at) - Date.parse(run.created_at))
        : undefined;

    return (
      <ReplyView
        markdown={markdown}
        streaming={false}
        ended
        latest={latest}
        at={createdAt !== undefined && Number.isFinite(createdAt) ? createdAt : undefined}
        workedMs={workedMs}
        entryId={answer.id}
        clipped={clipped}
        expanding={expanding}
        onExpand={onExpand}
      />
    );
  }

  if (latest && liveText !== "") {
    return <ReplyView markdown={liveText} streaming ended={false} latest />;
  }

  return null;
}

export interface TurnViewProps {
  readonly turn: ChatsTurn;
  readonly run?: ChatsRunView;
  readonly running?: boolean;
  readonly latest?: boolean;
  readonly live?: ChatsLive;
  readonly liveText?: string;
  readonly cwd?: string;
  readonly density?: ToolCallDensity;
  readonly expandedUserText?: string;
  readonly expandedAnswerText?: string;
  readonly expandingUser?: boolean;
  readonly expandingAnswer?: boolean;
  readonly onExpandUser?: () => void;
  readonly onExpandAnswer?: () => void;
}

export function TurnView({
  turn,
  run,
  running = false,
  latest = false,
  live,
  liveText,
  cwd,
  density = "compact",
  expandedUserText,
  expandedAnswerText,
  expandingUser = false,
  expandingAnswer = false,
  onExpandUser,
  onExpandAnswer,
}: TurnViewProps): ReactElement {
  return (
    <section
      style={{ display: "flex", flexDirection: "column", gap: conversation.rowGap }}
      data-turn-id={turn.id}
    >
      <TurnPromptView
        turn={turn}
        expandedText={expandedUserText}
        expanding={expandingUser}
        onExpand={onExpandUser}
      />
      <TurnWorkView
        turn={turn}
        run={run}
        running={running}
        live={live}
        cwd={cwd}
        density={density}
      />
      <TurnAnswerView
        turn={turn}
        run={run}
        latest={latest}
        liveText={liveText}
        expandedText={expandedAnswerText}
        expanding={expandingAnswer}
        onExpand={onExpandAnswer}
      />
      {run !== undefined && <TurnFailureView run={run} />}
    </section>
  );
}
