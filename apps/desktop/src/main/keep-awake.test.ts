import { expect, test } from "vitest";
import type { ChatsRow, SettingsSetting } from "@nyte-ai/sdk/server";
import { OFFLINE } from "./server-link.ts";
import type { ServerSnapshot } from "./server-link.ts";

import { holdAwake, shouldKeepAwake } from "./keep-awake.ts";

function row(status: ChatsRow["status"]): ChatsRow {
  return {
    id: `chat_${String(status)}`,
    title: "Chat",
    created_at: "2026-12-12T00:00:00Z",
    updated_at: "2026-12-12T00:00:00Z",
    sequence: "1",
    ...(status === undefined ? {} : { status }),
  };
}

function keepAwakeSetting(value: boolean | undefined): SettingsSetting {
  return {
    id: "agents.keep_awake",
    title: "Keep the Mac awake while agents work",
    type: "switch",
    source: "server",
    default: false,
    set: value !== undefined,
    ...(value === undefined ? {} : { value }),
  };
}

function snapshot(rows: readonly ChatsRow[], on: boolean | undefined): ServerSnapshot {
  return { ...OFFLINE, connected: true, rows, settings: [keepAwakeSetting(on)] };
}

test("only a working run keeps the Mac awake, and only when the owner turned it on", () => {
  expect(shouldKeepAwake(snapshot([row("running")], true))).toBe(true);
  expect(shouldKeepAwake(snapshot([row("stopping")], true))).toBe(true);
  expect(shouldKeepAwake(snapshot([row("running")], false))).toBe(false);
  expect(shouldKeepAwake(snapshot([row("running")], undefined))).toBe(false);
  expect(shouldKeepAwake(snapshot([row("queued"), row("unresponsive")], true))).toBe(false);
  expect(shouldKeepAwake(snapshot([row(undefined), row("failed")], true))).toBe(false);
  expect(shouldKeepAwake({ ...snapshot([row("running")], true), connected: false })).toBe(false);
});

test("the blocker is taken once while runs work and let go when they stop or the app closes", () => {
  const started: string[] = [];
  const stopped: number[] = [];
  const hold = holdAwake({
    start: (type) => {
      started.push(type);

      return started.length;
    },
    stop: (id) => {
      stopped.push(id);

      return true;
    },
  });

  hold.update(snapshot([row("running")], true));
  hold.update(snapshot([row("running"), row("running")], true));
  expect(started).toEqual(["prevent-app-suspension"]);

  hold.update(snapshot([row(undefined)], true));
  expect(stopped).toEqual([1]);

  hold.update(snapshot([row("running")], true));
  hold.close();
  hold.update(snapshot([row("running")], true));
  expect(started).toHaveLength(2);
  expect(stopped).toEqual([1, 2]);
  expect(hold.awake()).toBe(false);
});
