// oxlint-disable nyte-code/no-cross-package-relative-imports, typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion, typescript/no-unnecessary-type-assertion -- Reference parity entry mounts read-only apps/app components directly with legacy fixture shapes.

import "@nyte-ai/ui/styles/schema.stylex";
import "@nyte-ai/ui/fonts/inter.css";
import "@fontsource-variable/jetbrains-mono";
import "../../app/src/theme/global.css";
import "./parity-freeze.css";

import "../../app/src/shell/needs-you-list.deferred.tsx";

import { applyDisplayMode, applyTint } from "@nyte-ai/ui/appearance";
import { ToastProvider, toast } from "@nyte-ai/ui/toast";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
} from "@tanstack/react-router";
import { StrictMode, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { createRoot } from "react-dom/client";

import { AccountFooter } from "../../app/src/chat-list/account-footer.tsx";
import { ChatList } from "../../app/src/chat-list/chat-list.tsx";
import { SearchPalette } from "../../app/src/chat-list/search-palette.tsx";
import { ChatScope } from "../../app/src/chat/chat-scope.tsx";
import { BlankConversation } from "../../app/src/chat/composer/blank-conversation.tsx";
import { ComposerFooter } from "../../app/src/chat/composer/composer-footer.tsx";
import { ComposerFrame } from "../../app/src/chat/composer/composer-frame.tsx";
import { ComposerQueue, usePendingRows } from "../../app/src/chat/composer/composer-queue.tsx";
import { ChangesFooter } from "../../app/src/chat/transcript/changes-footer.tsx";
import { LiveTurn } from "../../app/src/chat/transcript/live-turn.tsx";
import { StepGroupView } from "../../app/src/chat/transcript/step-group.tsx";
import { ThinkingLine } from "../../app/src/chat/transcript/thinking-line.tsx";
import { TranscriptProvider } from "../../app/src/chat/transcript/transcript.tsx";
import { TurnItemView } from "../../app/src/chat/transcript/turn-view.tsx";
import { ApprovalTray } from "../../app/src/chat/trays/approval-tray.tsx";
import { QuestionDockContext } from "../../app/src/chat/trays/questions-state.ts";
import { QuestionTray } from "../../app/src/chat/trays/questions.tsx";
import { SecretTray } from "../../app/src/chat/trays/secrets.tsx";
import { toDesktopCatalog } from "../../app/src/data/catalog.ts";
import { queryClient } from "../../app/src/data/query-client.ts";
import { ModelPicker } from "../../app/src/models/model-picker.tsx";
import { WindowPanesProvider } from "../../app/src/tabs/window-panes.tsx";
import { NeedsYou } from "../../app/src/shell/needs-you.tsx";
import { WindowTabStrip } from "../../app/src/shell/window-tab-strip.tsx";
import { Sidebar, SidebarColumn } from "../../app/src/sidebar/sidebar.tsx";
import { applyTransparency } from "../../app/src/theme/appearance.ts";
import { shell } from "../../app/src/theme/schema.stylex.ts";

import {
  FOLDERS,
  IDS,
  NOW,
  SAMPLE_ATTACHMENT_BASE64,
  SAMPLE_COMPOSER_DRAFT,
  SAMPLE_NEEDS_YOU,
  SAMPLE_QUESTIONS,
  SAMPLE_THINKING_TEXT,
  SAMPLE_WINDOW_TABS,
} from "./fixtures.ts";
import {
  LEGACY_MODEL_CATALOG,
  LEGACY_QUEUED_MESSAGES,
  LEGACY_SESSIONS,
  LEGACY_TRANSCRIPT_MESSAGES,
} from "./legacy-fixtures.ts";
import { installReferenceFixtures } from "./reference-bridge.ts";
import { parseParityQuery } from "./scenarios.ts";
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

function ReferenceSidebarScenario(): ReactElement {
  return (
    <div {...props(styles.sidebarFrame)}>
      <Sidebar>
        <SidebarColumn>
          <ChatList />
          <AccountFooter />
        </SidebarColumn>
      </Sidebar>
    </div>
  );
}

function ReferenceSidebarSearchScenario(): ReactElement {
  return (
    <div {...props(styles.stage)}>
      <SearchPalette
        open
        recentSessions={LEGACY_SESSIONS.filter((s) => s.parent === null) as never}
        onOpenChange={NOOP}
        onOpenSession={NOOP}
        home
        trigger={<button type="button">Search</button>}
      />
    </div>
  );
}

function ReferenceTranscriptContent(): ReactElement {
  const desktopCatalog = toDesktopCatalog(LEGACY_MODEL_CATALOG as never);
  const selectedModel = desktopCatalog.models[0];
  const messages = LEGACY_TRANSCRIPT_MESSAGES;
  const userTurn1 = messages[0];
  const thinkingPart = messages[1];
  const toolCalls = messages.slice(2, 11);
  const proseReply = messages[11];
  const userTurn2Failed = messages[12];
  const userTurn3Stopped = messages[13];
  const userTurn4Live = messages[14];
  const liveThinkingPart = messages[15];

  const branchModel = {
    catalog: desktopCatalog,
    selected: selectedModel,
    thinkingLevel: "high" as const,
    modes: [] as const,
    onChange: NOOP,
  };

  return (
    <TranscriptProvider
      sessionId={IDS.chatPinnedWorking as never}
      paneId={"pane_01" as never}
    >
      <div {...props(styles.transcriptColumn)}>
        <TurnItemView
          row={
            { kind: "part", key: "u1", group: "t1", leads: true, sticky: true, message: userTurn1 } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />

        <ThinkingLine
          message={thinkingPart as never}
          text={SAMPLE_THINKING_TEXT}
          live={false}
          thoughtKey="think-settled"
        />
        <ThinkingLine
          message={liveThinkingPart as never}
          text={SAMPLE_THINKING_TEXT}
          live
          thoughtKey="think-live"
        />

        <StepGroupView
          messages={toolCalls as never}
          cwd={FOLDERS.nyte}
          added={42}
          removed={11}
          running={false}
          density="detailed"
        />

        <TurnItemView
          row={
            {
              kind: "response",
              key: "r1",
              group: "t1",
              leads: false,
              sticky: false,
              messages: [proseReply],
              ended: true,
              latest: true,
              workedMs: 18_400,
            } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />

        <ChangesFooter
          view={
            {
              kind: "card",
              files: [
                {
                  path: "apps/renderer/src/transcript/transcript.tsx",
                  added: 28,
                  removed: 7,
                  status: "modified",
                },
                {
                  path: "apps/renderer/src/sidebar/chat-sidebar.tsx",
                  added: 14,
                  removed: 4,
                  status: "modified",
                },
              ],
            } as never
          }
        />

        <TurnItemView
          row={
            {
              kind: "part",
              key: "u2",
              group: "t2",
              leads: true,
              sticky: true,
              message: userTurn2Failed,
            } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />
        <TurnItemView
          row={
            {
              kind: "failure",
              key: "f2",
              group: "t2",
              leads: false,
              sticky: false,
              failure: {
                class: "quota",
                message: "Provider quota reached.",
                resetsAt: NOW + 2 * 3_600_000 + 15 * 60_000,
              },
            } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />

        <TurnItemView
          row={
            {
              kind: "part",
              key: "u3",
              group: "t3",
              leads: true,
              sticky: true,
              message: userTurn3Stopped,
            } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />
        <TurnItemView
          row={
            {
              kind: "failure",
              key: "f3",
              group: "t3",
              leads: false,
              sticky: false,
              failure: { class: "aborted", message: "Stopped" },
            } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />

        <TurnItemView
          row={
            {
              kind: "part",
              key: "u4",
              group: "t4",
              leads: true,
              sticky: true,
              message: userTurn4Live,
            } as never
          }
          density="detailed"
          cwd={FOLDERS.nyte}
          onEditUser={async () => undefined}
          branchModel={branchModel as never}
        />
        <LiveTurn
          live={
            {
              state: "planning",
              planning: true,
              newest: NOW - 1200,
              awaiting: undefined,
              thought: "Verifying light and dark token contrast across all 11 parity scenarios…",
            } as never
          }
        />
      </div>
    </TranscriptProvider>
  );
}

function ReferenceComposerScenario(): ReactElement {
  const desktopCatalog = toDesktopCatalog(LEGACY_MODEL_CATALOG as never);
  const selectedModel = desktopCatalog.models[0];
  const [doc, setDoc] = useState({
    text: SAMPLE_COMPOSER_DRAFT,
    selection: { from: SAMPLE_COMPOSER_DRAFT.length, to: SAMPLE_COMPOSER_DRAFT.length },
  });
  const pending = LEGACY_QUEUED_MESSAGES as never;
  const queue = usePendingRows(IDS.chatPinnedWorking as never, pending);

  return (
    <ChatScope folder={{ id: IDS.workspaceNyte as never, path: FOLDERS.nyte, name: "nyte" }}>
      <div {...props(styles.padded)}>
        <ComposerQueue
          pending={pending}
          unsent={[]}
          expired={[]}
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
          document={doc as never}
          onDocumentChange={(next) => setDoc(next as never)}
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
            modes: [{ id: "plan", label: "Plan", active: true } as never],
            set: NOOP,
          }}
          model={
            <ModelPicker
              catalog={desktopCatalog}
              current={selectedModel}
              thinkingLevel="high"
              modes={[]}
              onChange={NOOP}
            />
          }
        />
        <ComposerFooter sessionId={IDS.chatPinnedWorking as never} active />
      </div>
    </ChatScope>
  );
}

function ReferenceComposerBlankScenario(): ReactElement {
  return (
    <div {...props(styles.stage)}>
      <BlankConversation paneId={"pane_01" as never} inputRef={NOOP} />
    </div>
  );
}

function ReferenceModelPickerScenario(): ReactElement {
  const desktopCatalog = toDesktopCatalog(LEGACY_MODEL_CATALOG as never);
  const selectedModel = desktopCatalog.models[0];

  return (
    <div {...props(styles.pickerAnchor)}>
      <ModelPicker
        open
        catalog={desktopCatalog}
        current={selectedModel}
        thinkingLevel="high"
        modes={[]}
        onChange={NOOP}
      />
    </div>
  );
}

function ReferenceApprovalScenario(): ReactElement {
  return (
    <div {...props(styles.padded)}>
      <ApprovalTray sessionId={IDS.chatPinnedWorking as never} disabled={false} />
    </div>
  );
}

function ReferenceQuestionScenario(): ReactElement {
  const dock = {
    request: {
      part: "part_question_live",
      questions: SAMPLE_QUESTIONS,
      late: false,
    },
    field: SAMPLE_QUESTIONS[0],
    origin: undefined,
    current: 0,
    total: SAMPLE_QUESTIONS.length,
    last: false,
    document: { text: "", selection: { from: 0, to: 0 } },
    pending: false,
    settled: false,
    error: undefined,
    answered: [false, false],
    isSelected: (label: string) => label === SAMPLE_QUESTIONS[0].options[0].label,
    select: NOOP,
    changeDocument: NOOP,
    jump: NOOP,
    advance: async () => ({ kind: "next" as const }),
    dismiss: async () => ({ kind: "sent" as const }),
  };

  return (
    <QuestionDockContext.Provider value={dock as never}>
      <div {...props(styles.padded)}>
        <QuestionTray disabled={false} viewport={null} />
      </div>
    </QuestionDockContext.Provider>
  );
}

function ReferenceSecretScenario(): ReactElement {
  return (
    <div {...props(styles.padded)}>
      <SecretTray sessionId={IDS.chatPinnedWorking as never} disabled={false} />
    </div>
  );
}

function ReferenceNeedsYouScenario(): ReactElement {
  useMountEffect(() => {
    for (const item of SAMPLE_NEEDS_YOU) {
      toast.add({
        id: item.id,
        type: item.type,
        title: item.title,
        description: item.description,
        timeout: 0,
        actionProps: { children: item.actionLabel, onClick: NOOP },
      });
    }
  });

  return (
    <div {...props(styles.needsYouAnchor)}>
      <NeedsYou />
    </div>
  );
}

function ReferenceWindowFullScenario(): ReactElement {
  const tabItems = SAMPLE_WINDOW_TABS.map((tab) => ({
    id: tab.id,
    title: tab.title,
    tooltip: tab.title,
    sessions: [tab.chatId],
    chat: tab.chatId,
    glyph: "new-chat" as const,
    preview: false,
    split: undefined,
  }));

  useMountEffect(() => {
    for (const item of SAMPLE_NEEDS_YOU) {
      toast.add({
        id: `win_${item.id}`,
        type: item.type,
        title: item.title,
        description: item.description,
        timeout: 0,
      });
    }
  });

  return (
    <div {...props(styles.desktopShell)}>
      <header {...props(styles.titlebar)}>
        <div {...props(styles.titlebarTabs)}>
          <WindowTabStrip
            tabs={tabItems as never}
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
              openBeside: NOOP,
              archive: NOOP,
              remove: NOOP,
            }}
          />
        </div>
        <NeedsYou />
      </header>

      <div {...props(styles.desktopBody)}>
        <Sidebar>
          <SidebarColumn>
            <ChatList />
            <AccountFooter />
          </SidebarColumn>
        </Sidebar>

        <main {...props(styles.mainCard)}>
          <ReferenceTranscriptContent />
          <div {...props(styles.composerDock)}>
            <ApprovalTray sessionId={IDS.chatPinnedWorking as never} disabled={false} />
            <ReferenceComposerScenario />
          </div>
        </main>
      </div>
    </div>
  );
}

function ScenarioBody({ scenario }: { readonly scenario: ScenarioId }): ReactElement {
  switch (scenario) {
    case "sidebar":
      return <ReferenceSidebarScenario />;
    case "sidebar-search":
      return <ReferenceSidebarSearchScenario />;
    case "transcript":
      return (
        <div {...props(styles.stage)}>
          <ReferenceTranscriptContent />
        </div>
      );
    case "composer":
      return (
        <div {...props(styles.stage)}>
          <ReferenceComposerScenario />
        </div>
      );
    case "composer-blank":
      return <ReferenceComposerBlankScenario />;
    case "model-picker":
      return (
        <div {...props(styles.stage)}>
          <ReferenceModelPickerScenario />
        </div>
      );
    case "activity-approval":
      return (
        <div {...props(styles.stage)}>
          <ReferenceApprovalScenario />
        </div>
      );
    case "activity-question":
      return (
        <div {...props(styles.stage)}>
          <ReferenceQuestionScenario />
        </div>
      );
    case "activity-secret":
      return (
        <div {...props(styles.stage)}>
          <ReferenceSecretScenario />
        </div>
      );
    case "needs-you":
      return (
        <div {...props(styles.stage)}>
          <ReferenceNeedsYouScenario />
        </div>
      );
    case "window-full":
      return <ReferenceWindowFullScenario />;
  }
}

function createReferenceRouter(scenario: ScenarioId) {
  function RootComponent(): ReactNode {
    return (
      <WindowPanesProvider>
        <ScenarioBody scenario={scenario} />
      </WindowPanesProvider>
    );
  }

  const rootRoute = createRootRoute({
    component: RootComponent,
  });
  const indexRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/",
    component: () => null,
  });
  const sessionRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/session/$sessionId",
    component: () => null,
  });
  const settingsRoute = createRoute({
    getParentRoute: () => rootRoute,
    path: "/settings/$section",
    component: () => null,
  });

  return createRouter({
    routeTree: rootRoute.addChildren([indexRoute, sessionRoute, settingsRoute]),
    history: createMemoryHistory({ initialEntries: [`/session/${IDS.chatPinnedWorking}`] }),
  });
}

function ReferenceRoot({ scenario }: { readonly scenario: ScenarioId }): ReactElement {
  const [router] = useState(() => createReferenceRouter(scenario));

  return (
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </TooltipProvider>
    </QueryClientProvider>
  );
}

const { scenario, mode } = parseParityQuery(window.location.search);

document.documentElement.dataset["platform"] = "darwin";
document.documentElement.dataset["nyteSurface"] = "desktop";
applyDisplayMode(mode);
applyTint();
applyTransparency(false);
installReferenceFixtures(scenario);

const container = document.getElementById("root");

if (container !== null) {
  createRoot(container).render(
    <StrictMode>
      <ReferenceRoot scenario={scenario} />
    </StrictMode>,
  );
}
