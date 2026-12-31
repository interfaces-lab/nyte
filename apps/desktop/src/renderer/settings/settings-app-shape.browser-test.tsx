import type { Connection, ConnectionState } from "@nyte-ai/sdk/connect";
import type { SecretsSecret, SettingsSetting } from "@nyte-ai/sdk/server";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { createRoot } from "react-dom/client";
import { controlLooks } from "../../../test/control-shape.ts";
import type { ControlLook } from "../../../test/control-shape.ts";
import { SIGNED_OUT_PROVIDERS } from "../../../test/providers.ts";
import "../theme/tokens.stylex.ts";
import { SettingsApp, settingsPage } from "./settings-app.tsx";

const OPEN: Partial<ConnectionState> = { kind: "open", fit: "fits" };

const SETTINGS: readonly SettingsSetting[] = [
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
  {
    id: "agents.inline_ui",
    title: "Custom blocks in chat",
    type: "switch",
    source: "server",
    page: "chats",
    value: true,
  },
];

const SECRETS: readonly SecretsSecret[] = [
  { name: "PARALLEL_API_KEY", path: "/secrets/parallel", updated_at: "2026-01-02T00:00:00Z" },
];

const WATCHED: Readonly<Record<string, unknown>> = {
  "settings.watch": { settings: SETTINGS, sections: [] },
  "models.watch": {
    connected: true,
    disabled: [],
    default: {},
    listings: [],
    providers: SIGNED_OUT_PROVIDERS,
  },
};

const stub = {
  state: { get: () => OPEN, subscribe: () => () => undefined },
  supports: () => true,
  async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
    if (Object.hasOwn(WATCHED, method)) yield WATCHED[method];
    await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
  },
  call: (method: string) =>
    method === "secrets.list"
      ? Promise.resolve({ secrets: SECRETS })
      : new Promise(() => undefined),
};

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the Settings window only reads its state, its watches and the saved secrets
const connection = stub as unknown as Connection;

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

async function until(found: () => boolean): Promise<void> {
  while (!found()) await nextFrame();
  await nextFrame();
}

function pageTitle(): string {
  return document.querySelector("main h1")?.textContent ?? "";
}

export async function run(): Promise<string> {
  const host = document.createElement("div");

  host.style.height = "100vh";
  document.body.append(host);
  applyDisplayMode("light");
  settingsPage.set("general");
  const root = createRoot(host);

  try {
    root.render(<SettingsApp connection={connection} />);
    await until(() => pageTitle() === "General");

    const pages: Record<string, ControlLook[]> = {};
    const entries = [...host.querySelectorAll<HTMLElement>("nav [data-nav-group] button")];

    for (const entry of entries) {
      entry.click();
      await until(() => entry.getAttribute("aria-current") !== null && pageTitle() !== "");
      pages[pageTitle()] = controlLooks(host);
    }

    entries.find((entry) => entry.textContent === "Models")?.click();
    await until(() => pageTitle() === "Models");
    [...document.querySelectorAll<HTMLElement>("main button")]
      .find((button) => button.textContent === "Manage…")
      ?.click();
    await until(() => document.querySelector('[data-slot="dialog-popup"] button') !== null);
    await Promise.all(document.getAnimations().map((animation) => animation.finished));
    const dialog = controlLooks(document.querySelector('[data-slot="dialog-popup"]') ?? document);

    return JSON.stringify({ pages, dialog });
  } finally {
    root.unmount();
    host.remove();
  }
}
