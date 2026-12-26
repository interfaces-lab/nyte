// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import type {
  ShellBridge,
  ShellDefaultApp,
  ShellGeneralSettings,
  ShellUpdates,
} from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { GeneralSettings } from "./general.tsx";
import { UpdateCard } from "./updates.tsx";
import { settle } from "../../../test/settle.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const fallback = getShellBridge();
const mounted: (() => void)[] = [];

interface Fake {
  readonly calls: string[];
  general(next: ShellGeneralSettings): void;
  updates(next: ShellUpdates): void;
}

function fakeShell(change: {
  readonly platform?: string;
  readonly defaultApp?: ShellDefaultApp;
  readonly updates?: ShellUpdates;
  readonly general?: ShellGeneralSettings;
}): Fake {
  const calls: string[] = [];
  let general: ShellGeneralSettings = change.general ?? { openIn: "nyte", startWith: "nyte" };
  let updates: ShellUpdates = change.updates ?? {
    version: "0.4.0",
    channel: "stable",
    state: { kind: "current" },
  };
  const generalListeners = new Set<(settings: ShellGeneralSettings) => void>();
  const updatesListeners = new Set<(next: ShellUpdates) => void>();
  const bridge: ShellBridge = {
    ...fallback,
    platform: change.platform ?? "darwin",
    getGeneralSettings: async () => general,
    setGeneralSettings: async (next) => {
      calls.push(`set ${JSON.stringify(next)}`);
      general = { ...general, ...next };

      return general;
    },
    onGeneralSettingsChange: (listener) => {
      generalListeners.add(listener);

      return () => generalListeners.delete(listener);
    },
    getDefaultApp: async () => change.defaultApp ?? { kind: "other", name: "Visual Studio Code" },
    makeDefaultApp: async () => {
      calls.push("make default");

      return { kind: "nyte" };
    },
    getUpdates: async () => updates,
    findUpdate: async () => {
      calls.push("find");
    },
    restartToUpdate: async () => {
      calls.push("restart");
    },
    onUpdatesChange: (listener) => {
      updatesListeners.add(listener);

      return () => updatesListeners.delete(listener);
    },
  };

  Object.assign(window, { nyteShell: bridge });

  return {
    calls,
    general: (next) => {
      general = next;
      for (const listener of generalListeners) listener(next);
    },
    updates: (next) => {
      updates = next;
      for (const listener of updatesListeners) listener(next);
    },
  };
}

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
  delete window.nyteShell;
});

async function render(node: React.ReactNode): Promise<HTMLElement> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() => root.render(node));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();

  return host;
}

function button(host: HTMLElement, name: string): HTMLButtonElement | undefined {
  return [...host.querySelectorAll("button")].find((node) => node.textContent === name);
}

async function click(target: HTMLElement | undefined): Promise<void> {
  await act(async () => target?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
  await settle();
}

test("General names what opens code files now, and Make Nyte Default goes once Nyte does", async () => {
  const shell = fakeShell({});
  const host = await render(<GeneralSettings />);

  expect(host.textContent).toContain("Open folders and files in");
  expect(host.textContent).toContain("Start with");
  expect(host.textContent).toContain("Visual Studio Code opens them now");

  await click(button(host, "Make Nyte Default"));

  expect(shell.calls).toEqual(["make default"]);
  expect(host.textContent).toContain("Nyte opens them");
  expect(button(host, "Make Nyte Default")).toBeUndefined();
});

test("General follows a change made in another window", async () => {
  const shell = fakeShell({});
  const host = await render(<GeneralSettings />);
  const shown = (): string[] =>
    [
      ...host.querySelectorAll(
        '[aria-label="Open folders and files in"], [aria-label="Start with"]',
      ),
    ].map((node) => node.textContent);

  expect(shown()).toEqual(["Nyte", "Nyte"]);
  await act(async () => shell.general({ openIn: "code", startWith: "nyte" }));
  expect(shown()).toEqual(["Nyte Code", "Nyte"]);
});

test("off macOS the Default app row hides, and in a browser only Developer mode is left", async () => {
  fakeShell({ platform: "linux" });
  const linux = await render(<GeneralSettings />);

  expect(linux.textContent).toContain("Start with");
  expect(linux.textContent).not.toContain("Default app");

  fakeShell({ platform: "web" });
  const web = await render(<GeneralSettings />);

  expect(web.textContent).not.toContain("Start with");
  expect(web.textContent).not.toContain("Check Now");
  expect(web.textContent).toContain("Developer mode");
});

test("General opens on the update card, above the app's rows", async () => {
  fakeShell({});
  const host = await render(<GeneralSettings />);
  const text = host.textContent ?? "";

  expect(text).toContain("Nyte is up to date");
  expect(button(host, "Check Now")).toBeDefined();
  expect(text.indexOf("Nyte is up to date")).toBeLessThan(
    text.indexOf("Open folders and files in"),
  );
});

test("a copy where Nyte isn't the default app to claim drops the section", async () => {
  fakeShell({ defaultApp: { kind: "unavailable" } });
  const host = await render(<GeneralSettings />);

  expect(host.textContent).not.toContain("Default app");
});

test("Updates checks on a click, then offers the restart once the update is ready", async () => {
  const shell = fakeShell({});
  const host = await render(<UpdateCard />);

  expect(host.textContent).toContain("Nyte is up to date");
  expect(host.textContent).toContain("Version 0.4.0");
  expect(host.textContent).toContain("Nightly gets a build each day, before it reaches Stable");

  await click(button(host, "Check Now"));
  expect(shell.calls).toEqual(["find"]);

  await act(async () =>
    shell.updates({
      version: "0.4.0",
      channel: "stable",
      state: { kind: "downloading", version: "0.4.1", percent: 10 },
    }),
  );
  expect(button(host, "Check Now")?.disabled).toBe(true);

  await act(async () =>
    shell.updates({
      version: "0.4.0",
      channel: "stable",
      state: { kind: "ready", version: "0.4.1" },
    }),
  );
  expect(button(host, "Check Now")).toBeUndefined();
  expect(host.textContent).toContain("Nyte 0.4.1 is ready");

  await click(button(host, "Restart to Update"));
  expect(shell.calls).toEqual(["find", "restart"]);
});

test("a copy that can't update has no button, only the reason", async () => {
  fakeShell({
    updates: {
      version: "0.4.0-dev",
      channel: "nightly",
      state: { kind: "idle" },
      unavailable: "This is a development build.",
    },
  });
  const host = await render(<UpdateCard />);

  expect(host.textContent).toContain("Nyte 0.4.0-dev");
  expect(host.textContent).toContain("This is a development build.");
  expect(button(host, "Check Now")).toBeUndefined();
  expect(host.querySelector('[aria-label="Channel"]')?.textContent).toBe("Nightly");
});

test("a staged build is ready to restart into, even where the feed can't update", async () => {
  const shell = fakeShell({
    updates: {
      version: "0.4.2",
      channel: "nightly",
      state: { kind: "idle" },
      unavailable: "NYTE_OFFLINE is set.",
      checkedAt: new Date(Date.now() - 15 * 60_000).toISOString(),
      staged: {
        version: "0.4.3-nightly.20261219",
        builtAt: new Date(Date.now() - 2 * 60_000).toISOString(),
        source: { commit: "abc1234def", dirty: false },
        parts: ["app"],
      },
    },
  });
  const host = await render(<UpdateCard />);

  expect(host.textContent).toContain("Nyte 0.4.3-nightly.20261219 is ready");
  expect(host.textContent).toContain(
    "Built 2 minutes ago from abc1234 · Last checked 15 minutes ago",
  );

  await click(button(host, "Restart to Update"));
  expect(shell.calls).toEqual(["restart"]);
});

test("an up-to-date copy says when it last checked", async () => {
  fakeShell({
    updates: {
      version: "0.4.0",
      channel: "stable",
      state: { kind: "current" },
      checkedAt: new Date(Date.now() - 3 * 3_600_000).toISOString(),
    },
  });
  const host = await render(<UpdateCard />);

  expect(host.textContent).toContain("Version 0.4.0 · Last checked 3 hours ago");
});

test("before a check has answered, the card gives the version alone", async () => {
  fakeShell({ updates: { version: "0.4.0", channel: "stable", state: { kind: "idle" } } });
  const host = await render(<UpdateCard />);

  expect(host.textContent).toContain("Nyte 0.4.0");
  expect(host.textContent).not.toContain("up to date");
});

test("the update card turns automatic installs off, and leaves the switch out of an app that has none", async () => {
  const shell = fakeShell({
    general: { openIn: "nyte", startWith: "nyte", installUpdates: true },
  });
  const host = await render(<UpdateCard />);
  const toggle = host.querySelector<HTMLElement>('[role="switch"]');

  expect(host.textContent).toContain("Install updates automatically");
  expect(toggle?.getAttribute("aria-checked")).toBe("true");
  await click(toggle ?? undefined);
  expect(shell.calls).toContain('set {"installUpdates":false}');

  fakeShell({});
  const older = await render(<UpdateCard />);

  expect(older.textContent).not.toContain("Install updates automatically");
});
