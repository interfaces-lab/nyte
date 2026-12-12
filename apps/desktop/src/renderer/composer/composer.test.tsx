import type { ModelsView, StoreItem } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Composer } from "./composer.tsx";
import { ComposerFooterBar, WorkspaceContextBar } from "./context-bar.tsx";
import { ModelChip } from "./model-chip.tsx";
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

function makeQueuedItem(id: string, text: string): StoreItem {
  return { id, delivery: "queue", text };
}

describe("ModelChip", () => {
  it("formats default model name and thinking level from ModelsView", () => {
    const html = renderToStaticMarkup(<ModelChip modelsView={SAMPLE_MODELS_VIEW} />);

    expect(html).toContain("Claude Sonnet 4.5");
    expect(html).toContain("Medium");
    expect(html).toContain('aria-description="Model: Claude Sonnet 4.5, Medium"');
  });

  it("formats explicit model and high thinking level", () => {
    const html = renderToStaticMarkup(
      <ModelChip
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
      <ModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-sonnet-4-5" }}
        thinking="off"
      />,
    );
    expect(offHtml).toContain("Claude Sonnet 4.5");
    expect(offHtml).toContain('aria-description="Model: Claude Sonnet 4.5"');
    expect(offHtml).not.toContain("Off");

    const unsupportedHtml = renderToStaticMarkup(
      <ModelChip
        modelsView={SAMPLE_MODELS_VIEW}
        model={{ provider: "anthropic", id: "claude-haiku-4-5" }}
        thinking="high"
      />,
    );
    expect(unsupportedHtml).toContain("Claude Haiku 4.5");
    expect(unsupportedHtml).toContain('aria-description="Model: Claude Haiku 4.5"');
    expect(unsupportedHtml).not.toContain("High");
  });

  it("falls back to first configured model when default is missing and handles undefined view", () => {
    const noDefaultView: ModelsView = {
      ...SAMPLE_MODELS_VIEW,
      default: {},
    };
    const fallbackHtml = renderToStaticMarkup(<ModelChip modelsView={noDefaultView} />);
    expect(fallbackHtml).toContain("Claude Sonnet 4.5");

    const emptyHtml = renderToStaticMarkup(<ModelChip modelsView={undefined} />);
    expect(emptyHtml).toContain("Choose a model");
  });
});

describe("Composer", () => {
  it("renders new-chat variant with default placeholder and disabled send when empty", () => {
    const html = renderToStaticMarkup(
      <Composer
        variant="new-chat"
        value=""
        onValueChange={() => undefined}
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
    const idleHtml = renderToStaticMarkup(
      <Composer
        variant="follow-up"
        value=""
        onValueChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(idleHtml).toContain("Add a follow-up");
    expect(idleHtml).toContain('data-testid="send-button"');
    expect(idleHtml).not.toContain('data-testid="stop-button"');

    const runningEmptyHtml = renderToStaticMarkup(
      <Composer
        variant="follow-up"
        value=""
        running
        onStop={() => undefined}
        onValueChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(runningEmptyHtml).toContain("Steer without stopping");
    expect(runningEmptyHtml).toContain('data-testid="stop-button"');
    expect(runningEmptyHtml).toContain('aria-label="Stop response"');
    expect(runningEmptyHtml).not.toContain('data-testid="send-button"');

    const runningWithTextHtml = renderToStaticMarkup(
      <Composer
        variant="follow-up"
        value="Check dark mode too"
        running
        onStop={() => undefined}
        onValueChange={() => undefined}
        onSubmit={() => undefined}
      />,
    );

    expect(runningWithTextHtml).toContain('data-testid="stop-button"');
    expect(runningWithTextHtml).toContain('data-testid="send-button"');
    expect(runningWithTextHtml).toContain("Check dark mode too");
  });

  it("renders attachments with remove actions", () => {
    const html = renderToStaticMarkup(
      <Composer
        variant="follow-up"
        value=""
        onValueChange={() => undefined}
        onSubmit={() => undefined}
        attachments={[
          { kind: "file", id: "f1", name: "notes.md" },
          { kind: "image", id: "i1", name: "shot.png", previewUrl: "data:image/png;base64,AA==" },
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
  });
});
