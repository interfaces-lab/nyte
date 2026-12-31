import type { ModelsView } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import { controlLooks } from "../../../test/control-shape.ts";
import "../theme/tokens.stylex.ts";
import { Composer } from "./composer.tsx";

const MODELS: ModelsView = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "claude-sonnet-4-5" }, thinking: "medium" },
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
      ],
    },
  ],
};

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

export async function run(): Promise<string> {
  const host = document.createElement("div");

  host.style.width = "640px";
  document.body.append(host);
  applyDisplayMode("light");
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <Composer
          variant="follow-up"
          document={{ text: "Check the build", selectionStart: 15, selectionEnd: 15 }}
          onDocumentChange={() => undefined}
          onSubmit={() => undefined}
          running
          onStop={() => undefined}
          modelsView={MODELS}
          onSelectModel={() => undefined}
          attachments={[
            {
              kind: "file",
              id: "notes",
              name: "notes.md",
              upload: { path: "/up/notes.md", name: "notes.md", mime: "text/markdown", size: 4 },
            },
          ]}
          onRemoveAttachment={() => undefined}
        />
      </TooltipProvider>,
    );
    while (document.querySelector('[data-testid="stop-button"]') === null) await nextFrame();
    await nextFrame();

    return JSON.stringify(controlLooks(host));
  } finally {
    root.unmount();
    host.remove();
  }
}
