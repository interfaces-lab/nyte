// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import { DEFAULT_SESSION_VIEW, nextDraft } from "@nyte-ai/sdk/view";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { App } from "../app.tsx";
import { composerDrafts } from "../composer/drafts.ts";
import { preferences } from "./sidebar-view.ts";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const DRAFT = "draft_handoff";

const TITLE = "Fix the draft -> working swap";

const MODELS = {
  connected: true,
  disabled: [],
  default: { model: { provider: "anthropic", id: "main" }, thinking: "high" },
  listings: [],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      kind: "api",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [{ id: "main", name: "Main", context_window: 1000, max_tokens: 100 }],
    },
  ],
};

const DESK = {
  id: "desk_main",
  label: "Main",
  revision: 1,
  tabs: [
    {
      id: "tab_a",
      preview: false,
      layout: { root: { kind: "pane", id: "pane_a", content: { kind: "draft", draft: DRAFT } } },
    },
  ],
  benches: [],
};

const unmounts: (() => void)[] = [];

beforeEach(() => {
  vi.stubGlobal("requestIdleCallback", (callback: () => void) => setTimeout(callback, 0));
  vi.stubGlobal("cancelIdleCallback", (handle: ReturnType<typeof setTimeout>) =>
    clearTimeout(handle),
  );
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
});

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  composerDrafts.forget(`tab:${DRAFT}`);
  preferences.byStatus.set(false);
  preferences.sidebarView.set(DEFAULT_SESSION_VIEW);
  document.body.innerHTML = "";
  vi.useRealTimers();
});

function fakeServer() {
  const created = Promise.withResolvers<ChatsRow>();
  const send = Promise.withResolvers<object>();
  const first: Readonly<Record<string, unknown>> = {
    "chats.watch": { chats: [] },
    "models.watch": MODELS,
    "desks.watch": { desks: [DESK] },
    "activity.watch": { records: [] },
    "workspaces.watch": { workspaces: [] },
  };
  const state = { kind: "open", server: { name: "Studio" }, fit: "fits" };
  const stub = {
    state: { get: () => state, subscribe: () => () => undefined },
    supports: () => true,
    async *watch(method: string) {
      if (Object.hasOwn(first, method)) yield first[method];
      if (method === "chats.watch") yield { chats: [await created.promise] };
      await new Promise(() => undefined);
    },
    call: (method: string, { id }: { id: string }) => {
      if (method === "chats.send") return send.promise;
      if (method !== "chats.create") return new Promise(() => undefined);
      const now = new Date().toISOString();

      created.resolve({
        id,
        title: TITLE,
        status: "running",
        created_at: now,
        updated_at: now,
        sequence: "1",
      });

      return Promise.resolve({});
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the state, watches and calls the window makes.
  return { connection: stub as unknown as Connection, send };
}

async function settle(): Promise<void> {
  await act(async () => {
    for (let index = 0; index < 40; index += 1) await Promise.resolve();
  });
}

const rows = () =>
  [
    ...document.querySelectorAll<HTMLElement>(
      '[data-testid="draft-row"], [data-testid="chat-row"]',
    ),
  ].map((row) => ({
    kind: row.dataset.testid,
    title: row.querySelector('[data-slot="row-label"]')?.textContent,
    selected: row.querySelector('[aria-current="page"]') !== null,
  }));

test.each(["chats", "status"] as const)(
  "in the %s list a sent draft and the chat it becomes never show two rows, and swap as soon as it is sent",
  async (list) => {
    preferences.byStatus.set(list === "status");
    preferences.sidebarView.set({ ...DEFAULT_SESSION_VIEW, grouping: "none" });
    const server = fakeServer();
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);

    composerDrafts.update(`tab:${DRAFT}`, (draft) =>
      nextDraft(draft, {
        kind: "typed",
        document: { text: TITLE, selectionStart: 0, selectionEnd: 0 },
      }),
    );
    vi.advanceTimersByTime(200);
    act(() => root.render(<App connection={server.connection} sharedDesk />));
    unmounts.push(() => act(() => root.unmount()));
    await settle();

    const draftRow = { kind: "draft-row", title: TITLE, selected: true };

    expect(rows()).toEqual([draftRow]);

    await act(async () =>
      host.querySelector<HTMLButtonElement>('[data-testid="send-button"]')?.click(),
    );
    await settle();
    expect(rows()).toEqual([draftRow]);

    server.send.resolve({});
    await settle();
    expect(rows()).toEqual([{ kind: "chat-row", title: TITLE, selected: true }]);
  },
);
