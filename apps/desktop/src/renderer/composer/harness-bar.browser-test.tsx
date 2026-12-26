import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { useState } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { HarnessBar } from "./harness-bar.tsx";
import { ManageProviders } from "../models/picker.tsx";
import type { Answerer } from "./harness.ts";

const WIDTHS = [600, 448, 280];

const provider = (id: string, name: string, kind: ModelsProvider["kind"]): ModelsProvider => ({
  id,
  name,
  kind,
  configured: true,
  models: [],
  sign_in: [],
  accounts: [],
});

const AGENTS = [
  provider("claude-code", "Claude Code", "harness"),
  provider("codex-cli", "Codex", "harness"),
  provider("opencode-acp", "OpenCode", "acp"),
  provider("gemini-acp", "Gemini CLI", "acp"),
  provider("copilot-acp", "GitHub Copilot", "acp"),
];

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function Row({ agents }: { readonly agents: readonly ModelsProvider[] }): ReactElement {
  const [answerer, setAnswerer] = useState<Answerer>({ kind: "chat" });

  return (
    <HarnessBar
      answerer={answerer}
      host="A Computer With a Very Long Name"
      agents={agents}
      off={[]}
      onSelect={setAnswerer}
      onSwitch={() => undefined}
    />
  );
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  const host = document.createElement("div");
  document.body.append(host);
  createRoot(host).render(
    <TooltipProvider>
      <Row agents={AGENTS} />
      <ManageProviders value={() => undefined}>
        <div data-alone="">
          <Row agents={[]} />
        </div>
      </ManageProviders>
    </TooltipProvider>,
  );

  await wait(200);
  const alone = [...host.querySelectorAll<HTMLElement>("[data-alone] button")];
  const buttons = [...host.querySelectorAll("button")].filter((each) => !alone.includes(each));

  const inReach = (button: HTMLElement): boolean => {
    const { left, right, top } = button.getBoundingClientRect();

    return [left + 2, right - 2].every((x) =>
      button.contains(document.elementFromPoint(x, top + 12)),
    );
  };

  const reached: Record<string, string[]> = {};

  for (const width of WIDTHS) {
    host.style.width = `${String(width)}px`;
    reached[width] = [];

    for (const { name } of AGENTS) {
      const agent = buttons.find((button) => button.textContent === name);

      agent?.click();
      await wait(200);

      if (
        agent &&
        [buttons[0], buttons[1], agent, buttons.at(-1)].every((each) => each && inReach(each))
      ) {
        reached[width].push(name);
      }
    }
  }

  const apart = [600, 448, 280, 200].filter((width) => {
    host.style.width = `${String(width)}px`;

    return alone.length === 3 && alone.every((button) => inReach(button));
  });

  return JSON.stringify({ reached, apart });
}
