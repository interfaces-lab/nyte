import { open } from "@nyte-ai/sdk/connect";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { SERVER_START_MS, startServer } from "@nyte-ai/sdk/server/testing";
import type { TestServer } from "@nyte-ai/sdk/server/testing";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { Desk, DeskOp } from "./desk.ts";
import { createDeskStore } from "./desk-store.ts";
import type { DeskStore } from "./desk-store.ts";

let server: TestServer;

beforeAll(async () => {
  server = await startServer();
}, SERVER_START_MS);

afterAll(async () => {
  await server.stop();
});

let ids = 0;

const nextId = (): string => `e2e-${String((ids += 1))}`;

function machine(
  desk: string,
  refused: string[] = [],
): { readonly store: DeskStore; readonly close: () => void } {
  const connection = open(localSocket(server.socket));
  const store = createDeskStore({
    connection,
    desk,
    label: "Shared",
    createId: nextId,
    onRefused: (code) => refused.push(code),
  });

  return {
    store,
    close: () => {
      store.close();
      connection.close();
    },
  };
}

function until(store: DeskStore, check: (desk: Desk) => boolean): Promise<Desk> {
  return new Promise((resolve) => {
    const look = (): boolean => {
      const snapshot = store.getSnapshot();

      if (snapshot.status !== "ready" || snapshot.pending > 0 || !check(snapshot.desk)) {
        return false;
      }
      resolve(snapshot.desk);

      return true;
    };

    if (look()) return;
    const stop = store.subscribe(() => {
      if (look()) stop();
    });
  });
}

const draftTab = (tab: string): DeskOp => ({
  kind: "tab.open",
  new_tab: {
    id: tab,
    preview: false,
    layout: { root: { kind: "pane", id: `${tab}-pane`, content: { kind: "draft", draft: tab } } },
  },
});

test("two machines on one desk see one arrangement: a split on one shows on the other, and a resize comes back", async () => {
  const a = machine("desk_e2e");
  const b = machine("desk_e2e");

  await until(a.store, () => true);
  await until(b.store, () => true);

  expect(a.store.change([draftTab("t-work")])).toBe(true);
  expect(
    a.store.change([
      {
        kind: "pane.open",
        layout: { tab: "t-work" },
        new_pane: { id: "p-side", content: { kind: "draft", draft: "p-side" } },
        place: { kind: "beside", target: "t-work-pane", edge: "end", split: "s-work" },
      },
    ]),
  ).toBe(true);

  const seen = await until(b.store, (desk) => {
    const root = desk.tabs.find((tab) => tab.id === "t-work")?.layout.root;

    return root?.kind === "split";
  });
  const root = seen.tabs.find((tab) => tab.id === "t-work")?.layout.root;

  expect(root?.kind === "split" && root.children.map((child) => child.node.id)).toEqual([
    "t-work-pane",
    "p-side",
  ]);

  b.store.change([
    { kind: "pane.resize", layout: { tab: "t-work" }, split: "s-work", sizes: [{ px: 300 }, 1] },
  ]);

  const resized = await until(a.store, (desk) => {
    const node = desk.tabs.find((tab) => tab.id === "t-work")?.layout.root;

    return node?.kind === "split" && typeof node.children[0].size !== "number";
  });

  expect(resized.revision).toBeGreaterThan(seen.revision);
  a.close();
  b.close();
}, 30_000);

test("two machines that put a chat into the same pane at once keep the first, and the other is told", async () => {
  const refusedOnA: string[] = [];
  const refusedOnB: string[] = [];
  const a = machine("desk_replace", refusedOnA);
  const b = machine("desk_replace", refusedOnB);

  await until(a.store, () => true);
  a.store.change([draftTab("t-one")]);
  const hasTab = (desk: Desk): boolean => desk.tabs.some((tab) => tab.id === "t-one");

  await until(a.store, hasTab);
  await until(b.store, hasTab);

  const showChat = (chat: string): DeskOp => ({
    kind: "pane.replace",
    layout: { tab: "t-one" },
    pane: "t-one-pane",
    content: { kind: "chat", chat: `chat_${chat}` },
  });
  const chatA = crypto.randomUUID();
  const chatB = crypto.randomUUID();

  a.store.change([showChat(chatA)]);
  b.store.change([showChat(chatB)]);

  const shown = (desk: Desk) => {
    const root = desk.tabs.find((tab) => tab.id === "t-one")?.layout.root;

    return root?.kind === "pane" && root.content.kind === "chat" ? root.content.chat : undefined;
  };
  const onA = shown(await until(a.store, (desk) => shown(desk) !== undefined));
  const onB = shown(await until(b.store, (desk) => shown(desk) === onA));

  expect(onB).toBe(onA);
  expect([...refusedOnA, ...refusedOnB]).toEqual(["conflict"]);
  expect(onA === `chat_${chatA}` ? refusedOnB : refusedOnA).toEqual(["conflict"]);
  a.close();
  b.close();
}, 30_000);

test("edits made at once on two machines both land, in the server's one order", async () => {
  const a = machine("desk_race");
  const b = machine("desk_race");

  await until(a.store, () => true);
  await until(b.store, () => true);

  a.store.change([draftTab("t-a")]);
  b.store.change([draftTab("t-b")]);

  const both = (desk: Desk): boolean =>
    ["t-a", "t-b"].every((id) => desk.tabs.some((tab) => tab.id === id));
  const onA = await until(a.store, both);
  const onB = await until(b.store, both);

  expect(onA.tabs.map((tab) => tab.id)).toEqual(onB.tabs.map((tab) => tab.id));
  a.close();
  b.close();
}, 30_000);
