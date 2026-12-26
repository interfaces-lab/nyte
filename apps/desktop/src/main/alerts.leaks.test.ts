import type { ChatsRow } from "@nyte-ai/sdk/server";
import { afterEach, expect, test } from "vitest";
import { expectCollected } from "../../test/collectable.ts";
import { app, Notification, resetElectron } from "../../test/fake-electron.ts";
import { listenerCounts } from "../../test/listener-counts.ts";
import { Alerts, showNotification } from "./alerts.ts";
import { OFFLINE } from "./server-link.ts";

const KEPT = 100;

const CHAT: ChatsRow = {
  id: "chat_1",
  title: "Fix the build",
  created_at: "2026-12-11T10:00:00Z",
  updated_at: "2026-12-11T10:05:00Z",
  sequence: "1",
};

afterEach(() => {
  resetElectron();
});

function shown(then: (notification: Notification) => void = () => undefined): WeakRef<object> {
  let ref = new WeakRef<object>({});

  Notification.heard = (notification) => {
    ref = new WeakRef(notification);
    then(notification);
  };
  showNotification({ title: "Done" }, () => undefined);
  Notification.heard = undefined;

  return ref;
}

test("at most the latest 100 notifications are kept, and one that is clicked or closed is let go at once", async () => {
  const refs: Record<string, WeakRef<object>> = {};

  for (let index = 0; index < KEPT + 5; index += 1) {
    const ref = shown();

    if (index < 5) refs[`oldest ${String(index)}, past the latest ${String(KEPT)}`] = ref;
  }
  for (let index = 0; index < 3; index += 1) {
    refs[`clicked ${String(index)}`] = shown((notification) =>
      queueMicrotask(() => notification.emit("click")),
    );
    refs[`closed ${String(index)}`] = shown((notification) =>
      queueMicrotask(() => notification.emit("close")),
    );
  }

  await expectCollected(refs);
});

test("telling the person, again and again, adds no listener to the app", () => {
  let told = 0;

  Notification.heard = () => {
    told += 1;
  };
  const alerts = new Alerts({ focused: () => false, openChat: () => undefined });
  const after = listenerCounts(app);

  for (let index = 0; index <= 20; index += 1) {
    alerts.update({
      ...OFFLINE,
      connected: true,
      rows: [CHAT],
      records: [{ id: `ask_${String(index)}`, app: "chats", state: "blocked", chat: CHAT.id }],
    });
  }

  expect(told).toBe(20);
  expect(listenerCounts(app)).toEqual(after);
});
