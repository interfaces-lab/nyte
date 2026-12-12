// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { ModelsView, StoreItem } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it } from "vitest";
import { Composer } from "./composer.tsx";
import { ComposerFooterBar, WorkspaceContextBar } from "./context-bar.tsx";
import { chatContext } from "@nyte-ai/sdk/view";
import { ContextMeter } from "./context-meter.tsx";
import { ChatModelChip } from "../models/chat-model-chip.tsx";
import { QueuedTray } from "./queued-tray.tsx";

const SAMPLE_MODELS_VIEW: ModelsView = {
  connected: true,
  default: {
    model: { provider: "anthropic", id: "claude-sonnet-4-5" },
    thinking: "medium",
  },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [
        {
          id: "claude-sonnet-4-5",
          name: "Claude Sonnet 4.5",
          context_window: 200_000,
          max_tokens: 16_384,
          thinking: ["off", "low", "medium", "high"],
          default_thinking: "medium",
        },
        {
          id: "claude-haiku-4-5",
          name: "Claude Haiku 4.5",
          context_window: 200_000,
          max_tokens: 8192,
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
          context_window: 256_000,
          max_tokens: 16_384,
          thinking: ["low", "medium", "high"],
          default_thinking: "medium",
        },
      ],
    },
  ],
};

const EMPTY = { text: "", selectionStart: 0, selectionEnd: 0 };

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

function render(element: ReactElement): string {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(element));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host.innerHTML;
}

function makeQueuedItem(id: string, text: string): StoreItem {
  return { id, delivery: "queue", text };
}

describe("ChatModelChip", () => {
  it("formats default model name and thinking level from ModelsView", () => {
    const html = renderToStaticMarkup(
      <ChatModelChip modelsView={SAMPLE_MODELS_VIEW} model={undefined} thinking={undefined} />,
    );

    expect(html).toContain("Claude Sonnet 4.5");
    expect(html).toContain("Medium");
    expect(html).toContain('aria-description="Model: Claude Sonnet 4.5, Medium"');
  });

  it("formats explicit model and high thinking level", () => {
    const html = renderToStaticMarkup(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="high"
      />,
    );

    expect(html).toContain("Claude Sonnet 4.5");
    expect(html).toContain("High");
    expect(html).toContain('aria-description="Model: Claude Sonnet 4.5, High"');
  });

  it("omits thinking detail when thinking is off or unsupported", () => {
    const offHtml = renderToStaticMarkup(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="off"
      />,
    );
    expect(offHtml).toContain("Claude Sonnet 4.5");
    expect(offHtml).toContain('aria-description="Model: Claude Sonnet 4.5"');
    expect(offHtml).not.toContain("Off");

    const unsupportedHtml = renderToStaticMarkup(
      <ChatModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-haiku-4-5" }}
        thinking="high"
      />,
    );
    expect(unsupportedHtml).toContain("Claude Haiku 4.5");
    expect(unsupportedHtml).toContain('aria-description="Model: Claude Haiku 4.5"');
    expect(unsupportedHtml).not.toContain("High");
  });

  it("asks for a model when the chat has none and the server has no default, and while models load", () => {
    const noDefaultView: ModelsView = {
      ...SAMPLE_MODELS_VIEW,
      default: {},
    };
    const noDefaultHtml = renderToStaticMarkup(
      <ChatModelChip modelsView={noDefaultView} model={undefined} thinking={undefined} />,
    );
    expect(noDefaultHtml).toContain("Choose a model");

    const emptyHtml = renderToStaticMarkup(
      <ChatModelChip modelsView={undefined} model={undefined} thinking={undefined} />,
    );
    expect(emptyHtml).toContain("Choose a model");
  });
});

describe("Composer", () => {
  it("renders new-chat variant with default placeholder and disabled send when empty", () => {
    const html = render(
      <Composer
        variant="new-chat"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(html).toContain("Ask Nyte, or type / for skills and @ for context");
    expect(html).toContain('aria-label="Add to message"');
    expect(html).toContain('data-testid="send-button"');
    expect(html).toContain("disabled");
    expect(html).not.toContain('data-testid="stop-button"');
  });

  it("renders follow-up idle vs running states with Stop and Send buttons", () => {
    const idleHtml = render(
      <Composer
        variant="follow-up"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(idleHtml).toContain("Add a follow-up");
    expect(idleHtml).toContain('data-testid="send-button"');
    expect(idleHtml).not.toContain('data-testid="stop-button"');

    const runningEmptyHtml = render(
      <Composer
        variant="follow-up"
        document={EMPTY}
        running
        onStop={() => undefined}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(runningEmptyHtml).toContain("Steer without stopping");
    expect(runningEmptyHtml).toContain('data-testid="stop-button"');
    expect(runningEmptyHtml).toContain('aria-label="Stop response"');
    expect(runningEmptyHtml).not.toContain('data-testid="send-button"');

    const runningWithTextHtml = render(
      <Composer
        variant="follow-up"
        document={{ text: "Check dark mode too", selectionStart: 19, selectionEnd: 19 }}
        running
        onStop={() => undefined}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(runningWithTextHtml).toContain('data-testid="stop-button"');
    expect(runningWithTextHtml).toContain('data-testid="send-button"');
    expect(runningWithTextHtml).toContain("Check dark mode too");
  });

  it("renders attachments with remove actions", () => {
    const html = render(
      <Composer
        variant="follow-up"
        document={EMPTY}
        onDocumentChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          {
            kind: "file",
            id: "f1",
            name: "notes.md",
            upload: { path: "/up/notes.md", name: "notes.md", mime: "text/markdown", size: 4 },
          },
          {
            kind: "image",
            id: "i1",
            name: "shot.png",
            previewUrl: "data:image/png;base64,AA==",
            upload: { path: "/up/shot.png", name: "shot.png", mime: "image/png", size: 4 },
          },
        ]}
        onRemoveAttachment={() => undefined}
      />,
    );

    expect(html).toContain("notes.md");
    expect(html).toContain('alt="shot.png"');
    expect(html).toContain('aria-label="Remove notes.md"');
    expect(html).toContain('aria-label="Remove shot.png"');
  });
});

describe("QueuedTray", () => {
  it("renders nothing when there are no queued items", () => {
    expect(
      renderToStaticMarkup(
        <QueuedTray items={[]} enterSteers onSteer={() => undefined} onRemove={() => undefined} />,
      ),
    ).toBe("");
  });

  it("renders singular and plural headers, enterSteers hint, rows, and actions", () => {
    const singleHtml = renderToStaticMarkup(
      <QueuedTray
        items={[
          makeQueuedItem(
            "q1",
            "Once tests pass, also capture dark mode screenshots for the model picker popover.",
          ),
        ]}
        enterSteers
        onSteer={() => undefined}
        onRemove={() => undefined}
      />,
    );

    expect(singleHtml).toContain("1 queued message");
    expect(singleHtml).toContain(" · Enter to steer");
    expect(singleHtml).toContain(
      "Once tests pass, also capture dark mode screenshots for the model picker popover.",
    );
    expect(singleHtml).toContain('aria-label="Steer"');
    expect(singleHtml).toContain('aria-label="Remove queued message"');

    const pluralHtml = renderToStaticMarkup(
      <QueuedTray
        items={[makeQueuedItem("q1", "First follow-up"), makeQueuedItem("q2", "Second follow-up")]}
        enterSteers={false}
        onSteer={() => undefined}
        onRemove={() => undefined}
      />,
    );

    expect(pluralHtml).toContain("2 queued messages");
    expect(pluralHtml).not.toContain("Enter to steer");
    expect(pluralHtml).toContain("First follow-up");
    expect(pluralHtml).toContain("Second follow-up");
  });
});

describe("WorkspaceContextBar and ComposerFooterBar", () => {
  it("renders new-chat Home and This Mac controls, and includes branch when folder is set", () => {
    const homeHtml = renderToStaticMarkup(<WorkspaceContextBar />);
    expect(homeHtml).toContain("Home");
    expect(homeHtml).toContain("This Mac");

    const repoHtml = renderToStaticMarkup(
      <WorkspaceContextBar
        folder="/Users/dev/nyte"
        workspaces={[{ path: "/Users/dev/nyte", name: "nyte", exists: true }]}
        repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }}
      />,
    );
    expect(repoHtml).toContain("nyte");
    expect(repoHtml).toContain("big-refactor-2");
    expect(repoHtml).toContain("This Mac");
  });

  it("renders follow-up footer bar with read-only branch chip and machine menu", () => {
    const html = renderToStaticMarkup(
      <ComposerFooterBar repository={{ root: "/Users/dev/nyte", branch: "big-refactor-2" }} />,
    );

    expect(html).toContain('data-composer-footer=""');
    expect(html).toContain("big-refactor-2");
    expect(html).toContain("This Mac");
    expect(html).not.toContain("data-context-meter");
  });

  it("shows how full the chat's model context is, against its own model or the default", () => {
    const own = chatContext(
      150_000,
      { provider: "anthropic", id: "claude-haiku-4-5" },
      SAMPLE_MODELS_VIEW,
    );
    const html = renderToStaticMarkup(<ComposerFooterBar repository={undefined} context={own} />);

    expect(own).toEqual({ tokens: 150_000, window: 200_000 });
    expect(html).toContain("75% used");
    expect(html).toContain("150K / 200K");
    expect(chatContext(170_000, undefined, SAMPLE_MODELS_VIEW)).toEqual({
      tokens: 170_000,
      window: 200_000,
    });
    expect(chatContext(undefined, undefined, SAMPLE_MODELS_VIEW)).toBeUndefined();
    expect(chatContext(10, { provider: "gone", id: "x" }, SAMPLE_MODELS_VIEW)).toBeUndefined();
  });

  it("warns once the context is 80% full", () => {
    const calm = renderToStaticMarkup(
      <ContextMeter context={{ tokens: 158_000, window: 200_000 }} />,
    );
    const full = renderToStaticMarkup(
      <ContextMeter context={{ tokens: 160_000, window: 200_000 }} />,
    );

    expect(calm).toContain("79% used");
    expect(full).toContain("80% used");
    expect(full.match(/class="[^"]*"/u)?.[0]).not.toBe(calm.match(/class="[^"]*"/u)?.[0]);
  });
});
