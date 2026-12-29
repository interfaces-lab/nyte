import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { PlanLimits } from "./limits.tsx";
import { usageStyles } from "./usage-settings.stylex.ts";
import { props } from "@stylexjs/stylex";

declare global {
  interface Window {
    readonly rendererShot?: (payload: string) => void;
  }
}

const HOUR = 3_600_000;

const WEEK = 7 * 24 * 60;

const now = Date.now();

const claudeWindows = [
  {
    id: "seven_day",
    label: "Weekly",
    used_percent: 77,
    resets_at: now + 91 * HOUR,
    window_minutes: WEEK,
  },
  {
    id: "seven_day_Fable",
    label: "Fable weekly",
    used_percent: 28,
    resets_at: now + 91 * HOUR,
    window_minutes: WEEK,
  },
];

const codexWindows = [
  {
    id: "seven_day",
    label: "Weekly",
    used_percent: 1,
    resets_at: now + 147 * HOUR,
    window_minutes: WEEK,
  },
];

function provider(
  id: string,
  name: string,
  plan: string | undefined,
  windows: typeof claudeWindows,
): ModelsProvider {
  return {
    id,
    name,
    configured: true,
    sign_in: [],
    accounts: [{ id: "oauth", label: "Claude Pro or Max", method: "oauth", active: true }],
    models: [],
    limits: { plan, windows, observed_at: now },
  };
}

const PROVIDERS = [
  provider("claude-code", "Claude Code", "max", claudeWindows),
  provider("anthropic", "Anthropic", undefined, claudeWindows),
  provider("codex-cli", "Codex", "prolite", codexWindows),
  provider("openai-codex", "Codex", "prolite", codexWindows),
];

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the table only calls models.refresh_limits and asks whether the server has it
const connection = {
  call: () => Promise.resolve({}),
  state: { get: () => undefined, subscribe: () => () => undefined },
  supports: () => true,
} as unknown as Connection;

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function takeShot(name: string): Promise<void> {
  if (window.rendererShot === undefined) return;
  const taken = new Promise<void>((resolve) => {
    document.addEventListener("renderer-shot-taken", () => resolve(), { once: true });
  });

  window.rendererShot(name);
  await taken;
}

function edges(meter: Element, index: number): { left: number; right: number } {
  const box = meter.children[index]?.getBoundingClientRect();

  return { left: Math.round(box?.left ?? -1), right: Math.round(box?.right ?? -1) };
}

async function measure(width: number) {
  const host = document.createElement("div");
  host.style.cssText = `width:${String(width)}px;padding:16px;`;
  host.className = props(usageStyles.page).className ?? "";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <PlanLimits connection={connection} providers={PROVIDERS} />
      </TooltipProvider>,
    );
    while (document.querySelector('[role="meter"]') === null) await nextFrame();
    await nextFrame();
    await nextFrame();
    await takeShot(`limits-${String(width)}`);
    const meters = [...document.querySelectorAll('[role="meter"]')];

    return {
      groups: [...document.querySelectorAll('[role="group"]')].map((group) =>
        group.getAttribute("aria-label"),
      ),
      bars: meters.map((meter) => edges(meter, 1)),
      used: meters.map((meter) => edges(meter, 2)),
      resets: meters.map((meter) => edges(meter, 3)),
      heights: meters.map((meter) => Math.round(meter.getBoundingClientRect().height)),
      heads: [...document.querySelectorAll('[role="group"] > span:first-child')].map((head) =>
        Math.round(head.getBoundingClientRect().height),
      ),
    };
  } finally {
    root.unmount();
    host.remove();
  }
}

export async function run(): Promise<string> {
  return JSON.stringify({ wide: await measure(720), narrow: await measure(320) });
}
