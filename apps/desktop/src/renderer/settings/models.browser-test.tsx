import type { Connection } from "@nyte-ai/sdk/connect";
import type { ModelsProvider, SettingsSetting } from "@nyte-ai/sdk/server";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { ControlScope } from "@nyte-ai/ui/control-scope";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { ModelsSettings } from "./models.tsx";
import { settingsStyles } from "./settings.stylex.ts";

declare global {
  interface Window {
    readonly rendererShot?: (payload: string) => void;
  }
}

const styles = create({ page: { backgroundColor: role.bgBase, height: "100vh" } });

const API_KEY = [{ method: "api_key", name: "API key" }];

function provider(id: string, name: string, change: Partial<ModelsProvider>): ModelsProvider {
  return {
    id,
    name,
    configured: true,
    sign_in: [],
    accounts: [],
    models: [{ id: `${id}-main`, name: `${name} Main`, context_window: 1000, max_tokens: 100 }],
    ...change,
  };
}

const catalog = toModelCatalog({
  connected: true,
  disabled: ["codex-cli"],
  default: {},
  listings: [],
  problems: [],
  providers: [
    provider("anthropic", "Anthropic", {
      kind: "api",
      sign_in: [{ method: "oauth", name: "Claude Pro or Max" }, ...API_KEY],
      accounts: [{ id: "max", label: "Claude Pro or Max", method: "oauth", active: true }],
    }),
    provider("openai", "OpenAI", {
      kind: "api",
      configured: false,
      sign_in: API_KEY,
      models: [],
    }),
    provider("claude-code", "Claude Code", { kind: "harness" }),
    provider("codex-cli", "Codex", { kind: "harness" }),
    provider("antigravity", "Antigravity", {
      kind: "acp",
      configured: false,
      sign_in: [{ method: "oauth", name: "Google account" }, ...API_KEY],
      models: [],
    }),
  ],
});

const settings: readonly SettingsSetting[] = [
  {
    id: "web.search.provider",
    title: "Web search",
    type: "choice",
    choices: [{ value: "parallel", title: "Parallel" }],
    source: "default",
    value: "parallel",
  },
  {
    id: "web.search.key.parallel",
    title: "Parallel API key",
    type: "secret",
    source: "default",
    set: true,
  },
];

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the page only refreshes the models and lists the secrets
const connection = {
  call: () => Promise.resolve({ secrets: [] }),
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

function look(control: Element) {
  const { backgroundColor, boxShadow, color } = getComputedStyle(control);
  const { height } = control.getBoundingClientRect();

  return {
    name: control.getAttribute("aria-label") ?? control.textContent.trim(),
    paint: [backgroundColor, boxShadow, color, String(height)].join(" / "),
  };
}

export async function run(): Promise<string> {
  const host = document.createElement("div");

  host.className = props(settingsStyles.content, styles.page).className ?? "";
  document.body.append(host);
  const root = createRoot(host);

  try {
    applyDisplayMode("dark");
    root.render(
      <ControlScope shape="pill" size="md">
        <div {...props(settingsStyles.contentInner)}>
          <ModelsSettings
            connection={connection}
            catalog={catalog}
            catalogError={undefined}
            settings={settings}
          />
        </div>
      </ControlScope>,
    );
    while (document.querySelector('[data-slot="select-trigger"]') === null) await nextFrame();
    await nextFrame();
    await takeShot("models-dark");
    applyDisplayMode("light");
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    await nextFrame();
    await takeShot("models-light");

    const looks = [...host.querySelectorAll('button:not([role="switch"])')].map(look);

    host.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.click();
    while (document.querySelector('[data-slot="menu-sub-trigger"]') === null) await nextFrame();
    document.querySelector<HTMLElement>('[data-slot="menu-sub-trigger"]')?.click();
    while (document.querySelectorAll('[role="menu"]').length < 2) await nextFrame();
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    await nextFrame();
    await takeShot("models-menu");

    return JSON.stringify(looks);
  } finally {
    root.unmount();
    host.remove();
  }
}
