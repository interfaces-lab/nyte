// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Menu, MenuContent, MenuTrigger } from "@nyte-ai/ui/menu";
import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test } from "vitest";
import type { LandEnd, MoveChatEnd, PairingEnd, PairingStep } from "../../shared/hosts-contract.ts";
import { fakeBridge } from "../../../test/fake-hosts.ts";
import type { Asked } from "../../../test/fake-hosts.ts";
import { settle } from "../../../test/settle.ts";
import { repositoryName } from "./clone-dialog.tsx";
import { HostDialogs } from "./dialogs.tsx";
import { childFolder, parentFolder } from "./folder-dialog.tsx";
import { HostMenuItems } from "./host-menu-items.tsx";
import { MoveChatItems } from "./move-chat.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const unmounts: (() => void)[] = [];

beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  delete window.nyteHosts;
  document.body.innerHTML = "";
});

async function openMenu(items: ReactElement): Promise<void> {
  const place = document.createElement("div");

  document.body.append(place);
  const root = createRoot(place);

  await act(async () =>
    root.render(
      <ToastProvider>
        <Menu defaultOpen>
          <MenuTrigger>Menu</MenuTrigger>
          <MenuContent>{items}</MenuContent>
        </Menu>
        <HostDialogs />
        <ToastStack />
      </ToastProvider>,
    ),
  );
  unmounts.push(() => act(() => root.unmount()));
  await settle();
}

function find(role: string, name: string): HTMLElement {
  const found = [
    ...document.querySelectorAll<HTMLElement>(
      `[role="${role}"], ${role === "button" ? "button" : "none"}`,
    ),
  ].find((element) => element.textContent.trim() === name);

  if (found === undefined) {
    throw new Error(`no ${role} ${name} in ${document.body.textContent}`);
  }

  return found;
}

async function click(role: string, name: string): Promise<void> {
  await act(async () => find(role, name).click());
  await settle();
}

async function fill(value: string): Promise<void> {
  const input = document.querySelector<HTMLInputElement>('[role="dialog"] input');

  if (input === null) throw new Error("no input");
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

const dialogText = (): string => document.querySelector('[role="dialog"]')?.textContent ?? "";

test("the host menu turns the window to the host picked", async () => {
  const asked: Asked[] = [];

  window.nyteHosts = fakeBridge(asked);
  await openMenu(<HostMenuItems name="Workgyver" />);
  await click("menuitemradio", "Air");

  expect(asked).toEqual([{ what: "show", input: ["air", undefined] }]);
});

test("a window on another host can go back to this machine, or forget the host after asking", async () => {
  const asked: Asked[] = [];

  window.nyteHosts = fakeBridge(asked, { current: { id: "air", name: "Air" } });
  await openMenu(<HostMenuItems name="Air" />);
  await click("menuitem", "Forget Air…");
  expect(asked).toEqual([]);
  await click("button", "Forget Host");

  expect(asked).toEqual([{ what: "remove", input: "air" }]);
});

test("pairing shows the code to confirm, then opens the host", async () => {
  const asked: Asked[] = [];
  const paired = Promise.withResolvers<PairingEnd>();
  let tell: (step: PairingStep) => void = () => undefined;

  window.nyteHosts = fakeBridge(asked, {
    pair: (link) => {
      asked.push({ what: "pair", input: link });

      return paired.promise;
    },
    onPairing: (listener) => {
      tell = listener;

      return () => undefined;
    },
  });
  await openMenu(<HostMenuItems name="Workgyver" />);
  await click("menuitem", "Pair with a Host…");
  await fill(" nyte://pair?token=t ");
  await click("button", "Pair");
  await act(async () => tell({ kind: "code", host: "Air", code: "482 913" }));

  expect(dialogText()).toContain("482 913");
  await act(async () => paired.resolve({ kind: "paired", host: { id: "air", name: "Air" } }));
  await settle();

  expect(asked.filter(({ what }) => what !== "cancel")).toEqual([
    { what: "pair", input: "nyte://pair?token=t" },
    { what: "show", input: ["air", undefined] },
  ]);
});

test("a refused pairing says why and keeps the link to try again", async () => {
  window.nyteHosts = fakeBridge([], {
    pair: () => Promise.resolve({ kind: "failed", message: "The link expired." }),
  });
  await openMenu(<HostMenuItems name="Workgyver" />);
  await click("menuitem", "Pair with a Host…");
  await fill("nyte://pair?token=t");
  await click("button", "Pair");

  expect(document.querySelector('[role="alert"]')?.textContent).toBe("The link expired.");
  expect(document.querySelector<HTMLInputElement>('[role="dialog"] input')?.value).toBe(
    "nyte://pair?token=t",
  );
});

const CHAT = { chat: "chat_here", folder: "/work/repo", idle: true } as const;

test("a chat moves to the host picked, and the window follows it there", async () => {
  const asked: Asked[] = [];

  window.nyteHosts = fakeBridge(asked);
  await openMenu(<MoveChatItems {...CHAT} />);
  await click("menuitem", "Continue On");
  await click("menuitem", "Air");

  expect(asked).toEqual([
    { what: "move", input: { chat: "chat_here", folder: "/work/repo", host: "air" } },
    { what: "show", input: ["air", "chat_there"] },
  ]);
});

test("what a move left behind is named before the window leaves", async () => {
  const asked: Asked[] = [];

  window.nyteHosts = fakeBridge(asked, {
    moveChat: () =>
      Promise.resolve({
        kind: "moved",
        chat: "chat_there",
        left: [{ path: "video.mov", reason: "is untracked and larger than 8 MB" }],
      }),
  });
  await openMenu(<MoveChatItems {...CHAT} />);
  await click("menuitem", "Continue On");
  await click("menuitem", "Air");
  expect(dialogText()).toContain("video.mov is untracked and larger than 8 MB");
  expect(asked).toEqual([]);
  await click("button", "Open Chat");

  expect(asked).toEqual([{ what: "show", input: ["air", "chat_there"] }]);
});

test("a host without the project clones it first, then the chat moves", async () => {
  const asked: Asked[] = [];
  const ends: MoveChatEnd[] = [
    { kind: "no-project", remote: "git@example.com:o/repo.git", path: "/Users/me/repo" },
    { kind: "moved", chat: "chat_there", left: [] },
  ];

  window.nyteHosts = fakeBridge(asked, {
    moveChat: () => Promise.resolve(ends.shift() ?? { kind: "moved", chat: "chat_x", left: [] }),
  });
  await openMenu(<MoveChatItems {...CHAT} />);
  await click("menuitem", "Continue On");
  await click("menuitem", "Air");
  await click("button", "Clone and Move");

  expect(asked).toEqual([
    {
      what: "clone",
      input: { host: "air", url: "git@example.com:o/repo.git", path: "/Users/me/repo" },
    },
    { what: "show", input: ["air", "chat_there"] },
  ]);
});

const LANDED: LandEnd = {
  kind: "landed",
  move: "m1",
  folder: "/work/repo",
  branch: "nyte/from-1",
  files: 2,
  mixed: false,
  left: [],
};

test("changes come back on a branch, and reach the checkout only when asked", async () => {
  const asked: Asked[] = [];

  window.nyteHosts = fakeBridge(asked, {
    current: { id: "air", name: "Air" },
    land: () => Promise.resolve(LANDED),
  });
  await openMenu(<MoveChatItems {...CHAT} />);
  await click("menuitem", "Bring Changes to This Computer…");
  expect(dialogText()).toContain("nyte/from-1 in repo has 2 files changed");
  expect(asked).toEqual([]);
  await click("button", "Apply to Checkout");

  expect(asked).toEqual([{ what: "apply", input: { move: "m1", folder: "/work/repo" } }]);
  expect(dialogText()).toContain("The changes are uncommitted");
});

test("a conflict names the files and says nothing was applied", async () => {
  window.nyteHosts = fakeBridge([], {
    current: { id: "air", name: "Air" },
    land: () => Promise.resolve(LANDED),
    apply: () => Promise.resolve({ kind: "conflicts", files: ["shared.txt"] }),
  });
  await openMenu(<MoveChatItems {...CHAT} />);
  await click("menuitem", "Bring Changes to This Computer…");
  await click("button", "Apply to Checkout");

  expect(dialogText()).toContain("Nothing was applied");
  expect(dialogText()).toContain("shared.txt");
});

test("folders and repositories are named as git and the disk name them", () => {
  expect(
    ["git@github.com:o/app.git", "https://github.com/o/app", "ssh://h/o/app.git/"].map(
      repositoryName,
    ),
  ).toEqual(["app", "app", "app"]);
  expect([parentFolder("/a/b"), parentFolder("/a"), parentFolder("/")]).toEqual(["/a", "/", "/"]);
  expect([childFolder("/", "a"), childFolder("/a", "b")]).toEqual(["/a", "/a/b"]);
});
