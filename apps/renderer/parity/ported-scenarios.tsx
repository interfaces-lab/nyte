import type { ChatsEntry, ChatsWorkChange, IdEntry } from "@nyte-ai/sdk/server";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { ToastProvider, toast } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";

import { ApprovalTray } from "../src/activity/approval-tray.tsx";
import { QuestionDockContext } from "../src/activity/questions-state.ts";
import type { QuestionDock } from "../src/activity/questions-state.ts";
import { QuestionTray } from "../src/activity/questions.tsx";
import { SecretTray } from "../src/activity/secrets.tsx";
import { NeedsYou } from "../src/chrome/needs-you.tsx";
import { WindowTabStrip } from "../src/chrome/window-tab-strip.tsx";
import { windowTabItems } from "../src/chrome/tab-items.ts";
import { BlankConversation } from "../src/composer/blank-conversation.tsx";
import { ComposerFooter } from "../src/composer/composer-footer.tsx";
import { ComposerFrame } from "../src/composer/composer-frame.tsx";
import { ComposerQueue, usePendingRows } from "../src/composer/composer-queue.tsx";
import type { FeedRegistry } from "../src/feeds/connection.ts";
import { ModelPicker } from "../src/models/model-picker.tsx";
import { catalogFromModelsView } from "../src/models/model-picker-state.ts";
import type { PickerCatalog } from "../src/models/model-picker-state.ts";
import type { ComposerDocumentState } from "../src/composer/composer-document.ts";
import { AccountFooter } from "../src/sidebar/account-footer.tsx";
import { ChatList } from "../src/sidebar/chat-list.tsx";
import { SearchPalette } from "../src/sidebar/search-palette.tsx";
import { Sidebar, SidebarColumn } from "../src/sidebar/sidebar.tsx";
import { shell } from "../src/theme/schema.stylex.ts";
import { ChangesFooter } from "../src/transcript/changes-footer.tsx";
import { LiveTurn } from "../src/transcript/live-turn.tsx";
import { ReplyView } from "../src/transcript/reply-view.tsx";
import { stepItemsFromWork } from "../src/transcript/step-entries.ts";
import { StepGroupView } from "../src/transcript/step-group.tsx";
import { ThinkingLine } from "../src/transcript/thinking-line.tsx";
import {
  NO_TRANSCRIPT_CONTROLS,
  TranscriptContext,
} from "../src/transcript/transcript-context.tsx";
import { TurnFailureView, TurnPromptView } from "../src/transcript/turn-view.tsx";

import {
  FOLDERS,
  IDS,
  NOW,
  PORTED_ACTIVITY_RECORDS,
  PORTED_CHATS,
  PORTED_GIT_CHANGE,
  PORTED_INBOX,
  PORTED_MODELS_VIEW,
  PORTED_PINNED_IDS,
  PORTED_RUNS,
  PORTED_TURNS,
  PORTED_WORK_SNAPSHOT,
  PORTED_WORK_STEPS,
  PORTED_WORKSPACES,
  SAMPLE_ATTACHMENT_BASE64,
  SAMPLE_COMPOSER_DRAFT,
  SAMPLE_NEEDS_YOU,
  SAMPLE_PROSE_MARKDOWN,
  SAMPLE_QUESTIONS,
  SAMPLE_SECRET,
  SAMPLE_SHELL_OUTPUT,
  SAMPLE_THINKING_TEXT,
  SAMPLE_WINDOW_TABS,
  TIMESTAMPS,
} from "./fixtures.ts";
import type { ScenarioId } from "./scenarios.ts";

const styles = create({
  stage: {
    width: "100%",
    height: "100%",
    display: "flex",
    flexDirection: "column",
    backgroundColor: role.bgBase,
    color: role.contentPrimary,
    overflow: "hidden",
  },
  padded: {
    padding: 24,
    display: "flex",
    flexDirection: "column",
    gap: 16,
    height: "100%",
    boxSizing: "border-box",
    overflowY: "auto",
  },
  sidebarFrame: {
    width: 320,
    height: "100%",
    display: "flex",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  desktopShell: {
    display: "flex",
    flexDirection: "column",
    width: "100%",
    height: "100%",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  titlebar: {
    display: "flex",
    alignItems: "center",
    height: shell.titlebarHeight,
    paddingInlineStart: 78,
    paddingInlineEnd: 12,
    gap: 8,
    flexShrink: 0,
  },
  titlebarTabs: {
    flex: 1,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
  },
  desktopBody: {
    display: "flex",
    flex: 1,
    minHeight: 0,
  },
  mainCard: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minWidth: 0,
    minHeight: 0,
    backgroundColor: role.surfaceMaterial,
    marginInlineEnd: shell.cardInset,
    marginBlockEnd: shell.cardInset,
    borderRadius: shell.cardRadius,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
    overflow: "clip",
  },
  transcriptColumn: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    paddingBlock: 20,
    paddingInline: 28,
    display: "flex",
    flexDirection: "column",
    gap: 14,
  },
  composerDock: {
    flexShrink: 0,
    paddingInline: 24,
    paddingBlockEnd: 16,
    display: "flex",
    flexDirection: "column",
    gap: 8,
  },
  pickerAnchor: {
    padding: 24,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "flex-start",
  },
  needsYouAnchor: {
    padding: 24,
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "flex-end",
  },
});

const NOOP = () => undefined;
const ASYNC_NOOP = async () => undefined;

function makeFixtureStream<T>(event: T): AsyncIterable<T> {
  return {
    [Symbol.asyncIterator]() {
      let sent = false;

      return {
        async next() {
          if (!sent) {
            sent = true;

            return { value: event, done: false };
          }

          return new Promise<IteratorResult<T>>(() => undefined);
        },
        async return() {
          return { value: undefined, done: true };
        },
      };
    },
  };
}

/** Deterministic in-memory FeedRegistry serving PORTED_FIXTURES with zero sockets. */
export function createFixtureFeedRegistry(): FeedRegistry {
  const active = new Map<number, string>();
  let nextId = 0;

  const connection = {
    state: {
      get: () => ({ kind: "open" as const }),
      subscribe: () => () => undefined,
    },
    call: async () => ({}),
    watch: (method: string) => {
      if (method === "work.watch") {
        const event: ChatsWorkChange = {
          head: PORTED_WORK_SNAPSHOT.head,
          steps: [...PORTED_WORK_SNAPSHOT.steps],
          earlier: PORTED_WORK_SNAPSHOT.earlier,
          live: PORTED_WORK_SNAPSHOT.live,
        };

        return makeFixtureStream(event);
      }

      return makeFixtureStream({});
    },
    close: NOOP,
  };

  return {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Fixture stub implements only the Connection methods exercised by feed hooks.
    connection: connection as unknown as FeedRegistry["connection"],
    openFeeds: () => [...active.values()],
    openFeedCount: () => active.size,
    trackFeed(name: string) {
      nextId += 1;
      const id = nextId;
      active.set(id, name);

      return () => {
        active.delete(id);
      };
    },
    close: NOOP,
  };
}

function buildFixtureModelCatalog(): PickerCatalog {
  const base = catalogFromModelsView(PORTED_MODELS_VIEW);

  if (base === undefined) {
    throw new Error("PORTED_MODELS_VIEW must produce a PickerCatalog");
  }

  return {
    ...base,
    models: base.models.map((model) =>
      model.id === "claude-opus-4-1" || model.id === "gemini-2.5-pro"
        ? { ...model, defaultThinking: "high" as const }
        : model,
    ),
  };
}

const PORTED_ENTRIES_BY_ID: ReadonlyMap<IdEntry, ChatsEntry> = new Map<IdEntry, ChatsEntry>([
  [
    "entry_step_04",
    {
      id: "entry_step_04",
      number: 4,
      run: "run_01",
      created_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
      message: {
        role: "assistant",
        parts: [
          {
            type: "tool_call",
            id: "call_shell",
            name: "shell",
            input: { command: "pnpm --dir apps/renderer test" },
          },
          { type: "text", text: SAMPLE_SHELL_OUTPUT },
        ],
      },
    },
  ],
  [
    "entry_step_08_result",
    {
      id: "entry_step_08_result",
      number: 8,
      run: "run_01",
      created_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
      message: {
        role: "tool",
        parts: [
          {
            type: "text",
            text: JSON.stringify({
              query: "StyleX atomic CSS layer order",
              results: [
                {
                  title: "StyleX Docs",
                  url: "https://stylexjs.com/docs/learn/styling-ui/defining-styles",
                },
                {
                  title: "MDN @layer",
                  url: "https://developer.mozilla.org/en-US/docs/Web/CSS/@layer",
                },
                { title: "Playwright", url: "https://playwright.dev/docs/screenshots" },
              ],
            }),
          },
        ],
      },
    },
  ],
  [
    "entry_step_09",
    {
      id: "entry_step_09",
      number: 9,
      run: "run_01",
      created_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
      message: {
        role: "assistant",
        parts: [
          {
            type: "tool_call",
            id: "call_question",
            name: "question",
            input: {
              questions: SAMPLE_QUESTIONS,
            },
          },
        ],
      },
    },
  ],
  [
    "entry_step_09_result",
    {
      id: "entry_step_09_result",
      number: 9,
      run: "run_01",
      created_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
      message: {
        role: "tool",
        parts: [
          {
            type: "text",
            text: JSON.stringify({
              answers: [["Glass vibrancy"], ["Exact + AA (<=4)"]],
            }),
          },
        ],
      },
    },
  ],
  [
    "entry_step_10",
    {
      id: "entry_step_10",
      number: 10,
      run: "run_01",
      created_at: new Date(TIMESTAMPS.twelveMinutesAgo).toISOString(),
      message: {
        role: "assistant",
        parts: [
          {
            type: "tool_call",
            id: "call_secret",
            name: "request_secret",
            input: {
              label: SAMPLE_SECRET.label,
              name: "LINEAR_API_KEY",
            },
          },
        ],
      },
    },
  ],
]);

const SIDEBAR_ASKS = new Map<string, string>([
  [IDS.chatWaiting, "Needs attention"],
  [IDS.chatFailed, "Provider quota reached. Resets in 2h 15m."],
]);

function PortedSidebarContent(): ReactElement {
  const activeChats = PORTED_CHATS.filter((c) => c.archived !== true);
  const archivedChats = PORTED_CHATS.filter((c) => c.archived === true);

  return (
    <Sidebar open desktop onWidthChange={NOOP}>
      <SidebarColumn>
        <ChatList
          chats={activeChats}
          archivedChats={archivedChats}
          workspaces={PORTED_WORKSPACES}
          drafts={[]}
          selectedChatId={IDS.chatPinnedWorking}
          blockedChatIds={new Set([IDS.chatWaiting])}
          pinnedChatIds={new Set(PORTED_PINNED_IDS)}
          askByChatId={SIDEBAR_ASKS}
          openWorkspacePath={FOLDERS.nyte}
          homePath={FOLDERS.home}
          onSelectChat={NOOP}
          onNewChat={NOOP}
          onSelectDraft={NOOP}
          onDeleteDraft={NOOP}
          onPinChat={NOOP}
          onRenameChat={NOOP}
          onArchiveChat={NOOP}
          onDeleteChat={NOOP}
          onMarkRead={NOOP}
          onOpenSettings={NOOP}
        />
        <AccountFooter
          account={{ kind: "ready", account: { login: "workgyver" } }}
          updateState={{ kind: "idle" }}
          settingsOpen={false}
          onOpenSettings={NOOP}
          onCloseSettings={NOOP}
        />
      </SidebarColumn>
    </Sidebar>
  );
}

function PortedSidebarScenario(): ReactElement {
  return (
    <div {...props(styles.sidebarFrame)}>
      <PortedSidebarContent />
    </div>
  );
}

function PortedSidebarSearchScenario(): ReactElement {
  return (
    <div {...props(styles.stage)}>
      <SearchPalette
        open
        mac
        recentChats={PORTED_CHATS.filter((c) => c.archived !== true)}
        onOpenChange={NOOP}
        onOpenChat={NOOP}
        home
        trigger={<button type="button">Search</button>}
      />
    </div>
  );
}

function PortedTranscriptContent(): ReactElement {
  const toolSteps = PORTED_WORK_STEPS.slice(1);
  const items = stepItemsFromWork(toolSteps, { entriesById: PORTED_ENTRIES_BY_ID });
  const turn1 = PORTED_TURNS[0];
  const turn2 = PORTED_TURNS[1];
  const turn3 = PORTED_TURNS[2];
  const turn4 = PORTED_TURNS[3];
  const run2 = PORTED_RUNS[1];
  const run3 = PORTED_RUNS[2];

  return (
    <TranscriptContext
      value={{
        chatId: IDS.chatPinnedWorking,
        cwd: FOLDERS.nyte,
        density: "detailed",
        registry: undefined,
        workByTurn: undefined,
        entriesById: PORTED_ENTRIES_BY_ID,
        subagentsById: undefined,
        historyStalled: false,
        controls: NO_TRANSCRIPT_CONTROLS,
        setDock: NOOP,
        readEntry: async (entryId) => PORTED_ENTRIES_BY_ID.get(entryId),
        onEditTurn: ASYNC_NOOP,
        onFork: NOOP,
        onOpenChanges: NOOP,
      }}
    >
      <div {...props(styles.transcriptColumn)}>
        {turn1 !== undefined && <TurnPromptView turn={turn1} />}
        <ThinkingLine text={SAMPLE_THINKING_TEXT} live={false} thoughtKey="think-settled" />
        <ThinkingLine text={SAMPLE_THINKING_TEXT} streaming live thoughtKey="think-live" />
        <StepGroupView
          items={items}
          cwd={FOLDERS.nyte}
          added={42}
          removed={11}
          running={false}
          density="detailed"
        />
        <ReplyView
          markdown={SAMPLE_PROSE_MARKDOWN}
          streaming={false}
          ended
          latest
          at={TIMESTAMPS.twelveMinutesAgo + 18_400}
          workedMs={18_400}
          entryId="entry_reply_01"
        />
        <ChangesFooter
          view={{
            kind: "card",
            files: [
              { path: "apps/renderer/src/transcript/transcript.tsx", added: 28, removed: 7 },
              { path: "apps/renderer/src/sidebar/chat-sidebar.tsx", added: 14, removed: 4 },
            ],
          }}
        />
        {turn2 !== undefined && <TurnPromptView turn={turn2} />}
        {run2 !== undefined && <TurnFailureView run={run2} />}
        {turn3 !== undefined && <TurnPromptView turn={turn3} />}
        {run3 !== undefined && <TurnFailureView run={run3} />}
        {turn4 !== undefined && <TurnPromptView turn={turn4} />}
        <LiveTurn
          live={{
            state: "planning",
            planning: true,
            newest: new Date(NOW - 1200).toISOString(),
            thought: "Verifying light and dark token contrast across all 11 parity scenarios…",
          }}
        />
      </div>
    </TranscriptContext>
  );
}

function PortedTranscriptScenario(): ReactElement {
  return (
    <div {...props(styles.stage)}>
      <PortedTranscriptContent />
    </div>
  );
}

function PortedComposerContent(): ReactElement {
  const catalog = buildFixtureModelCatalog();
  const [doc, setDoc] = useState<ComposerDocumentState>({
    text: SAMPLE_COMPOSER_DRAFT,
    selectionStart: SAMPLE_COMPOSER_DRAFT.length,
    selectionEnd: SAMPLE_COMPOSER_DRAFT.length,
  });
  const queue = usePendingRows({
    pending: PORTED_INBOX,
    onRemoveInboxItem: NOOP,
    onMoveInboxItem: NOOP,
    onDeliverInbox: NOOP,
  });

  return (
    <div {...props(styles.padded)}>
      <ComposerQueue
        pending={PORTED_INBOX}
        unsent={[]}
        queue={queue}
        editingId={undefined}
        editBlock={null}
        enterSteers={false}
        onEdit={NOOP}
        onRemoveUnsent={NOOP}
        onResend={NOOP}
        onEditBlocked={NOOP}
        onReturn={NOOP}
      />
      <ComposerFrame
        surface="follow-up"
        document={doc}
        onDocumentChange={setDoc}
        onSubmit={NOOP}
        placeholder="Message Nyte…"
        attachments={[
          {
            id: "att_01",
            name: "sidebar-diff.svg",
            content: {
              type: "image",
              data: SAMPLE_ATTACHMENT_BASE64,
              mimeType: "image/svg+xml",
            },
          },
        ]}
        modes={{
          modes: [
            { id: "plan", title: "Plan", trigger: "plan", on: false, icon: null, tint: null },
          ],
          set: NOOP,
        }}
        model={
          <ModelPicker
            catalog={catalog}
            current={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
            thinkingLevel="high"
            modes={[]}
            onChange={NOOP}
            onManageProviders={NOOP}
          />
        }
      />
      <ComposerFooter
        active
        folder={FOLDERS.nyte}
        repository={PORTED_GIT_CHANGE.repository}
        branchSwitchable
        onCheckoutBranch={NOOP}
        showEnvironment
      />
    </div>
  );
}

function PortedComposerScenario(): ReactElement {
  return (
    <div {...props(styles.stage)}>
      <PortedComposerContent />
    </div>
  );
}

function PortedComposerBlankScenario(): ReactElement {
  const catalog = buildFixtureModelCatalog();

  return (
    <div {...props(styles.stage)}>
      <BlankConversation
        active
        folder={FOLDERS.nyte}
        workspaces={PORTED_WORKSPACES}
        repository={PORTED_GIT_CHANGE.repository}
        showEnvironment
        modelCatalog={catalog}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="high"
        onCheckoutBranch={NOOP}
        onSend={ASYNC_NOOP}
      />
    </div>
  );
}

function PortedModelPickerScenario(): ReactElement {
  const catalog = buildFixtureModelCatalog();

  return (
    <div {...props(styles.stage)}>
      <div {...props(styles.pickerAnchor)}>
        <ModelPicker
          open
          catalog={catalog}
          current={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
          thinkingLevel="high"
          modes={[]}
          onChange={NOOP}
          onManageProviders={NOOP}
        />
      </div>
    </div>
  );
}

function PortedApprovalScenario(): ReactElement {
  const record = PORTED_ACTIVITY_RECORDS.find((item) => item.kind === "permission");

  return (
    <div {...props(styles.stage)}>
      <div {...props(styles.padded)}>
        <ApprovalTray record={record} onAct={ASYNC_NOOP} />
      </div>
    </div>
  );
}

function PortedQuestionScenario(): ReactElement {
  const dock: QuestionDock = {
    request: {
      id: "part_question_live",
      chatId: IDS.chatWaiting,
      questions: SAMPLE_QUESTIONS,
      late: false,
      structured: true,
      actions: [
        { id: "0", label: SAMPLE_QUESTIONS[0].options[0].label },
        { id: "1", label: SAMPLE_QUESTIONS[0].options[1].label },
      ],
    },
    field: SAMPLE_QUESTIONS[0],
    origin: undefined,
    current: 0,
    total: SAMPLE_QUESTIONS.length,
    last: false,
    document: { text: "", selectionStart: 0, selectionEnd: 0 },
    pending: false,
    settled: false,
    error: undefined,
    answered: [false, false],
    isSelected: (label: string) => label === SAMPLE_QUESTIONS[0].options[0].label,
    select: NOOP,
    changeDocument: NOOP,
    jump: NOOP,
    advance: async () => ({ kind: "next" }),
    dismiss: async () => ({ kind: "sent" }),
  };

  return (
    <div {...props(styles.stage)}>
      <QuestionDockContext.Provider value={dock}>
        <div {...props(styles.padded)}>
          <QuestionTray disabled={false} />
        </div>
      </QuestionDockContext.Provider>
    </div>
  );
}

function PortedSecretScenario(): ReactElement {
  const record = PORTED_ACTIVITY_RECORDS.find((item) => item.kind === "secret");

  return (
    <div {...props(styles.stage)}>
      <div {...props(styles.padded)}>
        <SecretTray record={record} onAct={ASYNC_NOOP} onDismiss={NOOP} />
      </div>
    </div>
  );
}

function useSeedNeedsYou(prefix = ""): void {
  useMountEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (cancelled) return;
      for (const item of SAMPLE_NEEDS_YOU) {
        toast.add({
          id: `${prefix}${item.id}`,
          type: item.type,
          title: item.title,
          description: item.description,
          timeout: 0,
          ...(prefix === "" ? { actionProps: { children: item.actionLabel, onClick: NOOP } } : {}),
        });
      }
    });

    return () => {
      cancelled = true;
    };
  });
}

function PortedNeedsYouScenario(): ReactElement {
  useSeedNeedsYou();

  return (
    <div {...props(styles.stage)}>
      <div {...props(styles.needsYouAnchor)}>
        <NeedsYou />
      </div>
    </div>
  );
}

function PortedWindowFullScenario(): ReactElement {
  const tabItems = windowTabItems(
    {
      activeTabId: SAMPLE_WINDOW_TABS[0].id,
      tabs: SAMPLE_WINDOW_TABS.map((tab) => ({
        id: tab.id,
        place: { kind: "chat" as const, chatId: tab.chatId },
        preview: false,
      })),
      closed: [],
      recent: [SAMPLE_WINDOW_TABS[0].id],
    },
    PORTED_CHATS,
    new Set([IDS.chatWaiting]),
  );

  const approvalRecord = PORTED_ACTIVITY_RECORDS.find((item) => item.kind === "permission");
  useSeedNeedsYou("win_");

  return (
    <div {...props(styles.desktopShell)}>
      <header {...props(styles.titlebar)}>
        <div {...props(styles.titlebarTabs)}>
          <WindowTabStrip
            tabs={tabItems}
            activeTabId={SAMPLE_WINDOW_TABS[0].id}
            mac
            onActivate={NOOP}
            onClose={NOOP}
            onKeep={NOOP}
            onOpenParent={NOOP}
            onNewTab={NOOP}
            onReorder={NOOP}
            onCloseOthers={NOOP}
            onCloseToRight={NOOP}
            chat={{
              rename: NOOP,
              pin: NOOP,
              markRead: NOOP,
              archive: NOOP,
              remove: NOOP,
            }}
          />
        </div>
        <NeedsYou />
      </header>
      <div {...props(styles.desktopBody)}>
        <PortedSidebarContent />
        <main {...props(styles.mainCard)}>
          <PortedTranscriptContent />
          <div {...props(styles.composerDock)}>
            <ApprovalTray record={approvalRecord} onAct={ASYNC_NOOP} />
            <PortedComposerContent />
          </div>
        </main>
      </div>
    </div>
  );
}

/** Renders the requested parity scenario using the ported apps/renderer components. */
export function PortedScenarioRoot({ scenario }: { readonly scenario: ScenarioId }): ReactElement {
  let body: ReactElement;

  switch (scenario) {
    case "sidebar":
      body = <PortedSidebarScenario />;
      break;
    case "sidebar-search":
      body = <PortedSidebarSearchScenario />;
      break;
    case "transcript":
      body = <PortedTranscriptScenario />;
      break;
    case "composer":
      body = <PortedComposerScenario />;
      break;
    case "composer-blank":
      body = <PortedComposerBlankScenario />;
      break;
    case "model-picker":
      body = <PortedModelPickerScenario />;
      break;
    case "activity-approval":
      body = <PortedApprovalScenario />;
      break;
    case "activity-question":
      body = <PortedQuestionScenario />;
      break;
    case "activity-secret":
      body = <PortedSecretScenario />;
      break;
    case "needs-you":
      body = <PortedNeedsYouScenario />;
      break;
    case "window-full":
      body = <PortedWindowFullScenario />;
      break;
  }

  return (
    <TooltipProvider>
      <ToastProvider>{body}</ToastProvider>
    </TooltipProvider>
  );
}
