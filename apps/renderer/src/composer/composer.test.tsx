import type { ModelsView, StoreItem } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { installPerfBridge } from "../lib/perf.ts";
import { ModelCard, ModelPicker } from "../models/model-picker.tsx";
import {
  catalogFromModelsView,
  draftModel,
  modelTriggerLabel,
  pickerGroups,
  sessionModel,
  supportedThinkingLevel,
  thinkingLevelsFor,
  usageLine,
} from "../models/model-picker-state.ts";
import { mentionFileAt } from "../references/message-references.ts";
import {
  argumentToken,
  attachComposerFiles,
  BlankConversation,
  CLOSED_MENU,
  completionTrigger,
  Composer,
  composerEnterAction,
  ComposerFrame,
  composerKey,
  composerKeyIntent,
  ComposerQueue,
  ComposerReadOnly,
  createMentionSuggestionRanking,
  cycleModes,
  enterBehavior,
  findCommandArgument,
  folderBasename,
  imageAttachment,
  IME_KEY_CODE,
  measureKeystrokePaint,
  menuKey,
  mentionPreviewRows,
  nextIntake,
  nextMenu,
  NO_INTAKE,
  pickFor,
  planSubmission,
  readModes,
  startsGroup,
  submissionDelivery,
  suggestionsFor,
  takeFiles,
} from "./index.ts";
import type { ComposerEditorHandle, ComposerProps, KeySituation, KeyState } from "./index.ts";

function baseProps(overrides: Partial<ComposerProps> = {}): ComposerProps {
  return {
    chatId: undefined,
    folder: undefined,
    running: false,
    disabled: false,
    error: undefined,
    onSend: vi.fn(async () => undefined),
    onStop: vi.fn(),
    ...overrides,
  };
}

function keyEvent(overrides: Partial<KeyState> = {}): KeyState {
  return {
    key: "Enter",
    keyCode: 13,
    shiftKey: false,
    metaKey: false,
    ctrlKey: false,
    altKey: false,
    isComposing: false,
    repeat: false,
    defaultPrevented: false,
    ...overrides,
  };
}

function baseSituation(overrides: Partial<KeySituation> = {}): KeySituation {
  return {
    from: "editor",
    disabled: false,
    submitting: false,
    editing: false,
    empty: false,
    steerQueued: false,
    trayOpen: false,
    menuOpen: false,
    canStop: false,
    canRecall: false,
    canCycleMode: false,
    ...overrides,
  };
}

const SAMPLE_MODELS_VIEW: ModelsView = {
  connected: true,
  default: { model: { provider: "anthropic", id: "claude-sonnet-4" }, thinking: "medium" },
  listings: [
    { model: { provider: "anthropic", id: "claude-opus-4" }, starred: true },
    { model: { provider: "openai", id: "gpt-4.1-mini" }, hidden: true },
  ],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [],
      limits: {
        observed_at: 1_700_000_000,
        windows: [
          { id: "5h", label: "5-hour", used_percent: 42 },
          { id: "7d", label: "Weekly", used_percent: 78 },
        ],
      },
      models: [
        {
          id: "claude-sonnet-4",
          name: "Claude Sonnet 4",
          context_window: 200_000,
          max_tokens: 16_384,
          images: true,
          thinking: ["off", "low", "medium", "high"],
        },
        {
          id: "claude-opus-4",
          name: "Claude Opus 4",
          context_window: 200_000,
          max_tokens: 32_768,
          images: true,
          thinking: ["off", "medium", "high", "max"],
        },
      ],
    },
    {
      id: "openai",
      name: "OpenAI",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "gpt-5",
          name: "GPT-5",
          context_window: 400_000,
          max_tokens: 32_768,
          thinking: ["minimal", "low", "medium", "high"],
        },
        {
          id: "gpt-4.1-mini",
          name: "GPT-4.1 Mini",
          context_window: 128_000,
          max_tokens: 16_384,
        },
      ],
    },
    {
      id: "grok",
      name: "xAI",
      configured: false,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "grok-3",
          name: "Grok 3",
          context_window: 131_072,
          max_tokens: 16_384,
        },
      ],
    },
  ],
};

describe("steer vs queue key shortcuts and IME guard", () => {
  test("Enter submits, Cmd/Ctrl+Enter submits alternate, Shift+Enter inserts newline", () => {
    expect(composerEnterAction(keyEvent({ key: "Enter" }))).toBe("submit");
    expect(composerEnterAction(keyEvent({ key: "Enter", metaKey: true }))).toBe("submit-alternate");
    expect(composerEnterAction(keyEvent({ key: "Enter", ctrlKey: true }))).toBe("submit-alternate");
    expect(composerEnterAction(keyEvent({ key: "Enter", shiftKey: true }))).toBe("newline");
    expect(composerEnterAction(keyEvent({ key: "Enter", isComposing: true }))).toBe("none");
    expect(composerEnterAction(keyEvent({ key: "Enter", keyCode: IME_KEY_CODE }))).toBe("none");
  });

  test("submissionDelivery flips steer and queue on alternate shortcut", () => {
    expect(submissionDelivery("submit", "steer")).toBe("steer");
    expect(submissionDelivery("submit-alternate", "steer")).toBe("queue");
    expect(submissionDelivery("submit", "queue")).toBe("queue");
    expect(submissionDelivery("submit-alternate", "queue")).toBe("steer");
  });

  test("enterBehavior produces exact labels and placeholders for steer vs queue", () => {
    const steerRunning = enterBehavior({ kind: "running", preference: "steer" }, true);
    expect(steerRunning.delivery).toBe("steer");
    expect(steerRunning.title).toBe("Steer (Enter) · Queue (⌘Enter)");
    expect(steerRunning.placeholder).toBe("Steer without stopping");

    const queueRunning = enterBehavior({ kind: "running", preference: "queue" }, false);
    expect(queueRunning.delivery).toBe("queue");
    expect(queueRunning.title).toBe("Queue (Enter) · Steer (Ctrl+Enter)");
    expect(queueRunning.placeholder).toBe("Queue for next turn");
  });

  test("composerKey handles empty-Enter steer-queued, Escape priority, recall, and Shift+Tab mode cycle", () => {
    expect(
      composerKey(baseSituation({ empty: true, steerQueued: true }), keyEvent({ key: "Enter" })),
    ).toEqual({ kind: "steer-queued" });

    expect(
      composerKey(
        baseSituation({ editing: true, trayOpen: true, canStop: true }),
        keyEvent({ key: "Escape" }),
      ),
    ).toEqual({ kind: "cancel-edit" });

    expect(
      composerKey(baseSituation({ trayOpen: true, canStop: true }), keyEvent({ key: "Escape" })),
    ).toEqual({ kind: "dismiss-tray" });

    expect(composerKey(baseSituation({ canStop: true }), keyEvent({ key: "Escape" }))).toEqual({
      kind: "stop",
    });

    expect(
      composerKey(
        baseSituation({ canRecall: true }),
        keyEvent({ key: "ArrowUp", ctrlKey: true, altKey: true }),
      ),
    ).toEqual({ kind: "recall", direction: "older" });

    expect(
      composerKey(
        baseSituation({ canRecall: true }),
        keyEvent({ key: "ArrowDown", ctrlKey: true, altKey: true }),
      ),
    ).toEqual({ kind: "recall", direction: "newer" });

    expect(
      composerKey(baseSituation({ canCycleMode: true }), keyEvent({ key: "Tab", shiftKey: true })),
    ).toEqual({ kind: "cycle-mode" });
  });

  test("legacy composerKeyIntent keeps backwards-compatible behavior", () => {
    expect(composerKeyIntent({ key: "Enter", shiftKey: false, isComposing: false }, false)).toBe(
      "send",
    );
    expect(composerKeyIntent({ key: "Escape", shiftKey: false, isComposing: false }, true)).toBe(
      "stop",
    );
  });
});

describe("@ and / suggestion menu state machine", () => {
  test("completionTrigger and findCommandArgument detect @, /, and command args", () => {
    expect(completionTrigger("check @src/app", 14)).toEqual({
      kind: "@",
      start: 6,
      end: 14,
      query: "src/app",
    });
    expect(completionTrigger("(@readme", 8)).toEqual({
      kind: "@",
      start: 1,
      end: 8,
      query: "readme",
    });
    expect(completionTrigger("/comp", 5)).toEqual({
      kind: "/",
      start: 0,
      end: 5,
      query: "comp",
    });
    expect(findCommandArgument("/review src/main.ts", 19)).toEqual({
      command: "review",
      start: 8,
      query: "src/main.ts",
    });
  });

  test("suggestionsFor ranks commands, skills, files, and conversation mentions", () => {
    const files = [
      mentionFileAt("/repo/src/composer.tsx", "file", "/repo"),
      mentionFileAt("/repo/src/models/picker.tsx", "file", "/repo"),
    ];
    const ranking = createMentionSuggestionRanking(files);

    const mentionResults = suggestionsFor("mention", "comp", {
      commands: [],
      skills: [],
      mentions: ranking,
      hasConversationContext: true,
      recency: { accepted: [], opened: [] },
      frecency: {},
    });

    expect(mentionResults.map((entry) => entry.label)).toEqual(["composer.tsx"]);
    expect(mentionPreviewRows(files[1])).toEqual([
      { kind: "folder", label: "src" },
      { kind: "folder", label: "models" },
      { kind: "file", label: "picker.tsx" },
    ]);

    const slashResults = suggestionsFor("slash", "", {
      commands: [{ name: "compact", description: "Compact conversation", takesText: false }],
      skills: [{ name: "review", description: "Code review", path: "/skills/review.md" }],
      mentions: ranking,
      hasConversationContext: true,
      recency: { accepted: [], opened: [] },
      frecency: { "skill:review": 100 },
    });

    expect(slashResults.map((entry) => entry.id)).toEqual([
      "skill:review",
      "plugin-command:compact",
    ]);
    expect(startsGroup(slashResults[0], slashResults[1])).toBe(true);
  });

  test("nextMenu, menuKey, argumentToken, and pickFor track menu lifecycle", () => {
    const token = { kind: "slash" as const, start: 0, end: 3, query: "re" };
    const opened = nextMenu(CLOSED_MENU, { kind: "token", token });
    expect(opened.token).toEqual(token);

    const selected = nextMenu(opened, { kind: "select", id: "skill:review" });
    expect(selected.active).toBe("skill:review");

    const dismissed = nextMenu(selected, { kind: "dismiss" });
    expect(dismissed.token).toBeUndefined();
    expect(nextMenu(dismissed, { kind: "token", token }).token).toBeUndefined();

    expect(menuKey(keyEvent({ key: "ArrowDown" }), { index: 1, count: 2 })).toEqual({
      kind: "move",
      to: 0,
    });
    expect(menuKey(keyEvent({ key: "Tab" }), { index: 0, count: 2 })).toEqual({ kind: "pick" });
    expect(menuKey(keyEvent({ key: "Escape" }), { index: 0, count: 2 })).toEqual({
      kind: "close",
    });

    const arg = argumentToken({ text: "/theme dark", selectionStart: 11, selectionEnd: 11 }, [
      { name: "theme", description: "Switch theme", completes: true },
    ]);
    expect(arg).toEqual({ kind: "argument", command: "theme", start: 7, end: 11, query: "dark" });

    const row = {
      kind: "skill" as const,
      id: "skill:review",
      label: "review",
      description: "Code review",
      icon: "skills" as const,
      skill: { name: "review", description: "Code review", path: "/skills/review.md" },
    };
    expect(pickFor(true, [row], "skill:review", () => [row])).toEqual({
      kind: "accept",
      suggestion: row,
    });
    expect(pickFor(false, [], "missing", () => [row])).toEqual({
      kind: "select",
      id: "skill:review",
    });
  });

  test("planSubmission separates slash commands from messages and blocks mixed commands", () => {
    const commands = [{ name: "compact", description: "Compact", takesText: false }];
    const ok = planSubmission({
      submission: {
        text: "/compact",
        references: [],
        parts: [{ kind: "text", text: "/compact" }],
      },
      attachments: [],
      commands: { kind: "loaded", commands },
      delivery: "steer",
    });
    expect(ok).toEqual({
      kind: "command",
      command: { name: "compact", argument: "" },
      delivery: "steer",
    });

    const blocked = planSubmission({
      submission: {
        text: "/compact",
        references: [],
        parts: [{ kind: "text", text: "/compact" }],
      },
      attachments: [imageAttachment("a.png", "image/png", new Uint8Array([1, 2, 3]))],
      commands: { kind: "loaded", commands },
      delivery: "steer",
    });
    expect(blocked).toEqual({ kind: "kept", message: "Send /compact by itself." });
  });
});

describe("file attachment intake", () => {
  test("reads inline images, inserts file references for local paths, and reports unreachable files", async () => {
    const inserted: unknown[] = [];
    const editor: ComposerEditorHandle = {
      readElement: () => null,
      focus: () => undefined,
      read: () => ({ text: "", references: [], parts: [] }),
      readDocument: () => ({ text: "", selectionStart: 0, selectionEnd: 0 }),
      replaceText: () => undefined,
      insertReference: (reference) => {
        inserted.push(reference);
      },
      dropReferences: () => undefined,
      attachFiles: async () => undefined,
    };

    const png = new File([new Uint8Array([137, 80, 78, 71])], "shot.png", { type: "image/png" });
    const ts = new File(["export const x = 1;"], "index.ts", { type: "text/plain" });
    const unsaved = new File(["hello"], "unsaved.txt", { type: "text/plain" });

    const result = await attachComposerFiles({
      files: [
        { file: png, kind: "file" },
        { file: ts, kind: "file" },
        { file: unsaved, kind: "file" },
      ],
      editor,
      resolveFilePath: (file) => (file === ts ? "/repo/index.ts" : ""),
    });

    expect(result.attachments).toHaveLength(1);
    expect(result.attachments[0]?.name).toBe("shot.png");
    expect(result.attachments[0]?.content.mimeType).toBe("image/png");
    expect(inserted).toHaveLength(1);
    expect(result.error).toBe("Save unsaved.txt to disk, then attach it again.");
  });

  test("takeFiles updates intake read counter and delivers attachments", async () => {
    let intake = NO_INTAKE;
    const delivered: string[] = [];
    const gif = new File([new Uint8Array([71, 73, 70])], "anim.gif", { type: "image/gif" });

    const error = await takeFiles({
      files: [{ file: gif, kind: "file" }],
      editor: null,
      signal: undefined,
      step: (event) => {
        intake = nextIntake(intake, event);
      },
      attach: (items) => {
        for (const item of items) delivered.push(item.name);
      },
    });

    expect(error).toBeUndefined();
    expect(intake).toEqual({ reads: 0, error: undefined });
    expect(delivered).toEqual(["anim.gif"]);
  });
});

describe("model picker filtering, thinking selection, and rendering", () => {
  test("catalogFromModelsView builds starred, provider, and hidden listings accurately", () => {
    const catalog = catalogFromModelsView(SAMPLE_MODELS_VIEW);
    expect(catalog).toBeDefined();

    const groups = pickerGroups(catalog!, undefined, "");
    expect(groups.map((group) => group.id)).toEqual(["favorites", "anthropic", "openai"]);
    expect(groups[0]?.options.map((option) => option.id)).toEqual(["claude-opus-4"]);
    expect(groups[2]?.options.map((option) => option.id)).toEqual(["gpt-5"]);

    const filtered = pickerGroups(catalog!, undefined, "gpt");
    expect(filtered.map((group) => group.id)).toEqual(["openai"]);
    expect(filtered[0]?.options.map((option) => option.id)).toEqual(["gpt-5"]);
  });

  test("thinkingLevelsFor, supportedThinkingLevel, usageLine, and trigger labels", () => {
    const catalog = catalogFromModelsView(SAMPLE_MODELS_VIEW)!;
    const sonnet = sessionModel(catalog, {
      model: { provider: "anthropic", id: "claude-sonnet-4" },
      thinking: "high",
    });

    expect(sonnet.option?.name).toBe("Claude Sonnet 4");
    expect(thinkingLevelsFor(sonnet.option)).toEqual(["off", "low", "medium", "high"]);
    expect(supportedThinkingLevel(sonnet.option, "max")).toBe("medium");
    expect(supportedThinkingLevel(sonnet.option, "high")).toBe("high");
    expect(modelTriggerLabel(sonnet.option, "high", [])).toEqual({
      name: "Claude Sonnet 4",
      detail: "High",
    });
    expect(usageLine(catalog.providers, sonnet.option!)).toBe("Anthropic · Weekly limit 78% used");
    expect(draftModel(undefined, catalog.defaults)).toEqual({
      provider: "anthropic",
      id: "claude-sonnet-4",
    });
  });

  test("ModelPicker and ModelCard render cleanly from pure fixture props", () => {
    const catalog = catalogFromModelsView(SAMPLE_MODELS_VIEW);
    expect(catalog).toBeDefined();
    if (catalog === undefined) return;
    const sonnet = catalog.models[0];
    expect(sonnet).toBeDefined();
    if (sonnet === undefined) return;

    const pickerHtml = renderToStaticMarkup(
      <ModelPicker
        modelsView={SAMPLE_MODELS_VIEW}
        current={{ provider: "anthropic", id: "claude-sonnet-4" }}
        thinkingLevel="high"
        onSelectModel={vi.fn()}
      />,
    );
    expect(pickerHtml).toContain("Claude Sonnet 4");
    expect(pickerHtml).toContain("High");

    const cardHtml = renderToStaticMarkup(
      <ModelCard
        option={sonnet}
        providers={catalog.providers}
        settings={{ thinking: "high", modes: [] }}
      />,
    );
    expect(cardHtml).toContain("200K context window");
    expect(cardHtml).toContain("High effort");
    expect(cardHtml).toContain("Anthropic · Weekly limit 78% used");
  });
});

describe("modes, queue tray, read-only chips, and fixture rendering", () => {
  test("readModes and cycleModes rotate through off and declared modes", () => {
    const modes = readModes([
      {
        id: "mode.plan",
        title: "Plan",
        type: "switch",
        source: "builtin",
        value: false,
        mode: { icon: "sparkle" },
      },
      {
        id: "mode.debug",
        title: "Debug",
        type: "switch",
        source: "builtin",
        value: true,
        mode: { icon: "console" },
      },
    ]);

    expect(modes.map((mode) => [mode.trigger, mode.on])).toEqual([
      ["plan", false],
      ["debug", true],
    ]);

    const set = vi.fn();
    cycleModes({ modes, set })?.();
    expect(set).toHaveBeenCalledWith({ "mode.plan": false, "mode.debug": false });
  });

  test("folderBasename extracts trailing directory segment and handles roots", () => {
    expect(folderBasename(undefined)).toBeUndefined();
    expect(folderBasename("/Users/dev/nyte")).toBe("nyte");
    expect(folderBasename("/Users/dev/nyte/")).toBe("nyte");
    expect(folderBasename("/")).toBe("/");
    expect(folderBasename("C:\\work\\project\\")).toBe("project");
  });

  test("ComposerQueue renders queued StoreItems, actions, and unsent failures", () => {
    const pending: StoreItem[] = [
      { id: "entry_1", delivery: "queue", text: "Fix the race in worker" },
      { id: "entry_2", delivery: "steer", text: "Also update tests" },
    ];
    const html = renderToStaticMarkup(
      <ComposerQueue
        pending={pending}
        unsent={[
          {
            item: { id: "entry_3", delivery: "queue", text: "Offline message" },
            reason: "Server unreachable",
            stopped: true,
          },
        ]}
        enterSteers
        onEdit={vi.fn()}
        onSteer={vi.fn()}
        onMove={vi.fn()}
        onCancel={vi.fn()}
        onResend={vi.fn()}
        onRemoveUnsent={vi.fn()}
      />,
    );

    expect(html).toContain("3 queued");
    expect(html).toContain("Enter to steer");
    expect(html).toContain("Fix the race in worker");
    expect(html).toContain("Offline message");
    expect(html).toContain("Server unreachable.");
    expect(html).toContain('aria-label="Edit queued message"');
    expect(html).toContain('aria-label="Steer"');
    expect(html).toContain('aria-label="Move Up"');
    expect(html).toContain('aria-label="Move Down"');
    expect(html).toContain('aria-label="Remove queued message"');
  });

  test("ComposerReadOnly renders inline skill chips, file chips, and links", () => {
    const html = renderToStaticMarkup(
      <ComposerReadOnly text="Run [$review](/skills/review.md) on @file:///repo/app.ts and https://nyte.ai" />,
    );

    expect(html).toContain('data-composer-chip="skill"');
    expect(html).toContain("/review");
    expect(html).toContain('data-composer-chip="file"');
    expect(html).toContain("app.ts");
    expect(html).toContain('href="https://nyte.ai"');
  });

  test("Composer, ComposerFrame, and BlankConversation render cleanly with pure fixtures", () => {
    const composerHtml = renderToStaticMarkup(
      <Composer
        {...baseProps({
          chatId: "chat_1",
          folder: "/Users/workgyver/Developer/nyte",
          running: true,
          modelsView: SAMPLE_MODELS_VIEW,
          model: { provider: "anthropic", id: "claude-sonnet-4" },
          thinking: "high",
          repository: { root: "/Users/workgyver/Developer/nyte", branch: "big-refactor-2" },
          pending: [{ id: "entry_q1", delivery: "queue", text: "Follow up next" }],
        })}
      />,
    );

    expect(composerHtml).toContain('data-testid="composer-input"');
    expect(composerHtml).toContain('data-testid="stop-button"');
    expect(composerHtml).toContain("Claude Sonnet 4");
    expect(composerHtml).toContain("big-refactor-2");
    expect(composerHtml).toContain("Follow up next");

    const frameHtml = renderToStaticMarkup(
      <ComposerFrame
        surface="follow-up"
        document={{ text: "Hello world", selectionStart: 11, selectionEnd: 11 }}
        onDocumentChange={vi.fn()}
        onSubmit={vi.fn()}
        placeholder="Add a follow-up"
      />,
    );
    expect(frameHtml).toContain("Hello world");
    expect(frameHtml).toContain('data-testid="send-button"');

    const blankHtml = renderToStaticMarkup(
      <BlankConversation
        folder="/Users/workgyver/Developer/nyte"
        workspaces={[
          {
            id: "ws_1",
            path: "/Users/workgyver/Developer/nyte",
            name: "nyte",
            exists: true,
            git: true,
            trusted: true,
            chats: 3,
          },
        ]}
        repository={{ root: "/Users/workgyver/Developer/nyte", branch: "main" }}
        modelsView={SAMPLE_MODELS_VIEW}
        onSend={vi.fn()}
      />,
    );

    expect(blankHtml).toContain('data-blank-conversation=""');
    expect(blankHtml).toContain("nyte");
    expect(blankHtml).toContain("main");
    expect(blankHtml).toContain("Claude Sonnet 4");
  });

  test("renders inline alert when error is set", () => {
    const html = renderToStaticMarkup(<Composer {...baseProps({ error: "Connection dropped" })} />);

    expect(html).toContain('role="alert"');
    expect(html).toContain("Connection dropped");
  });
});

describe("keystroke latency measurement", () => {
  test("measureKeystrokePaint records keydown-to-rAF paint duration via perf bridge", () => {
    const previousWindow = globalThis.window;
    const previousRaf = globalThis.requestAnimationFrame;

    const callbacks: FrameRequestCallback[] = [];
    Object.assign(globalThis, {
      window: {},
      requestAnimationFrame: (callback: FrameRequestCallback) => {
        callbacks.push(callback);

        return callbacks.length;
      },
    });

    try {
      installPerfBridge();
      globalThis.window.__nytePerf?.reset();

      const pending = { current: false };
      measureKeystrokePaint(pending);
      expect(pending.current).toBe(true);
      expect(callbacks).toHaveLength(1);

      measureKeystrokePaint(pending);
      expect(callbacks).toHaveLength(1);

      callbacks[0](performance.now());
      expect(pending.current).toBe(false);

      const samples = globalThis.window.__nytePerf?.keystrokeSamples() ?? [];
      expect(samples).toHaveLength(1);
      expect(samples[0]).toBeGreaterThanOrEqual(0);
      expect(samples[0]).toBeLessThan(100);
    } finally {
      Object.assign(globalThis, {
        window: previousWindow,
        requestAnimationFrame: previousRaf,
      });
    }
  });
});
