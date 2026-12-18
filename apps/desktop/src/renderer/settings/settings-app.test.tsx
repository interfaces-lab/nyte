// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { SettingsSetting } from "@nyte-ai/sdk/server";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import { SettingsApp, settingsPage } from "./settings-app.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const OPEN = { kind: "open", sameSchema: true } as const;

const SETTINGS: readonly SettingsSetting[] = [
  {
    id: "notifications.enabled",
    title: "Show notifications",
    type: "switch",
    source: "server",
    section: "Notifications",
  },
  {
    id: "storage.snapshot_days",
    title: "Keep run snapshots for (days)",
    type: "integer",
    source: "server",
    section: "Storage",
  },
  {
    id: "server.telemetry",
    title: "Share crash reports",
    type: "switch",
    source: "server",
  },
];

function fakeConnection(): Connection {
  const answers: Readonly<Record<string, unknown>> = {
    "settings.watch": {
      settings: SETTINGS,
      sections: [{ title: "Notifications", icon: "bell" }],
    },
  };
  const stub = {
    state: { get: () => OPEN, subscribe: () => () => undefined },
    async *watch(method: string, _params: unknown, call?: { signal?: AbortSignal }) {
      if (Object.hasOwn(answers, method)) yield answers[method];
      await new Promise((resolve) => call?.signal?.addEventListener("abort", resolve));
    },
    call: () => new Promise(() => undefined),
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state and watches the Settings window makes.
  return stub as unknown as Connection;
}

const mounted: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  localStorage.clear();
});

async function render(): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() => root.render(<SettingsApp connection={fakeConnection()} />));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }

  return host;
}

function rows(host: HTMLElement): string[][] {
  return [...host.querySelectorAll("nav section")].map((group) =>
    [...group.querySelectorAll("h2, button")].map((node) => node.textContent),
  );
}

test("the sidebar groups the pages under This Mac, All Devices and Server, with no Back row", async () => {
  settingsPage.set("editor");
  const host = await render();

  expect(rows(host)).toEqual([
    ["This Mac", "General", "Appearance", "Themes", "Editor", "Chats", "Updates", "Developer"],
    ["All Devices", "Agents", "Providers", "Secrets", "Notifications"],
    ["Server", "Server", "Storage", "Usage"],
  ]);
  expect(host.textContent).not.toContain("Back");
  expect(host.querySelector('[aria-label="Search Settings"]')).not.toBeNull();
});

test("a page says where its settings apply, and picking another is kept for next time", async () => {
  settingsPage.set("editor");
  const host = await render();

  expect(host.querySelector("h1")?.textContent).toBe("Editor");
  expect(host.textContent).toContain("Nyte Code and the Editor tab in Nyte, on this Mac.");
  expect(host.textContent).toContain("Line numbers");

  const notifications = [...host.querySelectorAll("nav button")].find(
    (button) => button.textContent === "Notifications",
  );

  await act(async () => notifications?.dispatchEvent(new MouseEvent("click", { bubbles: true })));

  expect(host.querySelector("h1")?.textContent).toBe("Notifications");
  expect(host.textContent).toContain(
    "Kept by the server, so every device paired with it shares these.",
  );
  expect(host.textContent).toContain("Show notifications");
  expect(settingsPage.get()).toBe("page:Notifications");
});

test("a server setting with no section shows on the app's General page, with no second General", async () => {
  settingsPage.set("general");
  const host = await render();
  const titles = [...host.querySelectorAll("nav button")].map((button) => button.textContent);

  expect(titles.filter((title) => title === "General")).toHaveLength(1);
  expect(host.querySelector("h1")?.textContent).toBe("General");
  expect(host.textContent).toContain("Nyte and Nyte Code on this Mac.");
  expect(host.textContent).toContain("Share crash reports");
  expect(settingsPage.get()).toBe("general");
});
