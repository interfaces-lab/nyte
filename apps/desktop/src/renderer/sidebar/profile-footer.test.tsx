// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Button } from "@nyte-ai/ui/button";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test } from "vitest";
import { SidebarLayers } from "../shell/sidebar-layers.tsx";
import { ProfileFooter } from "./profile-footer.tsx";
import type { ProfileAccount } from "./profile-footer.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const mounted: (() => void)[] = [];

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

async function settle(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  }
}

async function click(element: HTMLElement | undefined): Promise<void> {
  if (element === undefined) throw new Error("nothing to click");
  await act(async () => element.click());
  await settle();
}

const items = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];

async function openMenu(account: ProfileAccount | undefined): Promise<{
  readonly labels: readonly string[];
  readonly opened: readonly string[];
  readonly pick: (label: string) => Promise<void>;
}> {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const opened: string[] = [];
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() =>
    root.render(
      <ProfileFooter
        mac
        machineName="Studio"
        account={account}
        onCheckForUpdates={() => undefined}
        onOpenExternal={(url) => opened.push(url)}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await click(host.querySelector<HTMLElement>('[aria-haspopup="menu"]') ?? undefined);

  return {
    labels: items().map((item) => item.textContent.trim()),
    opened,
    pick: (label) => click(items().find((item) => item.textContent.trim() === label)),
  };
}

test("signed in, the menu has the update item, the account under GitHub, and feedback", async () => {
  const menu = await openMenu({ kind: "signed_in", login: "octocat" });

  expect(menu.labels).toEqual(["Check for Updates…", "octocat", "Give Feedback"]);
  expect(document.querySelector('[data-slot="menu-group-label"]')?.textContent).toBe("GitHub");

  await menu.pick("octocat");
  expect(menu.opened).toEqual(["https://github.com/octocat"]);
});

test("signed out, the GitHub item is how to sign the GitHub CLI in", async () => {
  const menu = await openMenu({ kind: "signed_out" });

  expect(menu.labels).toEqual(["Check for Updates…", "Sign In to GitHub…", "Give Feedback"]);

  await menu.pick("Sign In to GitHub…");
  expect(menu.opened).toEqual(["https://cli.github.com/manual/gh_auth_login"]);
});

test("without the GitHub CLI, the GitHub item is where to get it", async () => {
  const menu = await openMenu({ kind: "cli_missing" });

  expect(menu.labels).toEqual(["Check for Updates…", "Install GitHub CLI", "Give Feedback"]);

  await menu.pick("Install GitHub CLI");
  expect(menu.opened).toEqual(["https://cli.github.com"]);
});

test("until the server has said who is signed in, the menu has no GitHub group", async () => {
  const menu = await openMenu(undefined);

  expect(menu.labels).toEqual(["Check for Updates…", "Give Feedback"]);
  expect(document.querySelector('[data-slot="menu-group-label"]')).toBeNull();
});

test("closing Settings hands the keyboard's focus back to the gear that opened it", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const layers = (settingsOpen: boolean): void =>
    act(() =>
      root.render(
        <SidebarLayers
          settingsOpen={settingsOpen}
          settings={<Button data-sidebar-return>Back</Button>}
        >
          <ProfileFooter
            mac
            settingsOpen={settingsOpen}
            onCheckForUpdates={() => undefined}
            onOpenExternal={() => undefined}
          />
        </SidebarLayers>,
      ),
    );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  layers(true);
  host.querySelector<HTMLElement>('[data-sidebar-layer="settings"] button')?.focus();
  layers(false);

  expect(document.activeElement?.getAttribute("aria-label")).toBe("Settings");
});

test("an avatar that can't be loaded gives way to the account glyph", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() =>
    root.render(
      <ProfileFooter
        mac
        account={{ kind: "signed_in", login: "octocat", avatarUrl: "https://example.com/a.png" }}
        onCheckForUpdates={() => undefined}
        onOpenExternal={() => undefined}
      />,
    ),
  );
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });

  act(() => {
    host.querySelector("img")?.dispatchEvent(new Event("error"));
  });

  expect(host.querySelector("img")).toBeNull();
  expect(host.querySelector('[aria-haspopup="menu"] svg')).not.toBeNull();
  expect(host.querySelector('[aria-haspopup="menu"]')?.textContent).toBe("octocat");
});
