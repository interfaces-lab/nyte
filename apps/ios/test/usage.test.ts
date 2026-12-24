import { expect, it } from "vitest";
import { usageDays, usageReport } from "../src/inbox/usage.ts";
import type { ChatsUsageList, WorkspacesWorkspace } from "@nyte-ai/sdk/server";

const days = usageDays(new Date(2026, 0, 3).getTime(), 7);
const workspace: WorkspacesWorkspace = {
  id: "ws",
  path: "/repo",
  name: "repo",
  exists: true,
  git: true,
  trusted: true,
  chats: 1,
};
const model = { provider: "test", id: "A" };
const usage: ChatsUsageList = {
  chats: [
    { id: "chat_a", title: "Fix", folder: "/repo/src" },
    { id: "chat_b", title: "Build" },
  ],
  entries: [
    {
      day: "2025-12-28",
      chat: "chat_a",
      model,
      usage: { cost: 1, input: 10, output: 5, cache_read: 30, cache_write: 2 },
    },
    { day: "2026-01-03", chat: "chat_a", model, usage: { cost: 2, input: 1 } },
    {
      day: "2026-01-03",
      chat: "chat_b",
      model: { ...model, id: "B" },
      usage: { cost: 4, output: 8 },
    },
  ],
};

it("keeps the full chart and model colors when a day narrows the totals, chats and folders", () => {
  const report = usageReport(usage, days, [workspace], "cost", days[6]);
  expect(report.bars.map((bar) => bar.total)).toEqual([1, 0, 0, 0, 0, 0, 6]);
  expect(report.bars[0].parts).toEqual([0, 1]);
  expect(report.legend).toEqual([
    { name: "B", value: 4 },
    { name: "A", value: 2 },
  ]);
  expect(report.cost).toBe(6);
  expect(report.chatRows.map((row) => row.value)).toEqual([4, 2]);
  expect(report.folders).toEqual(
    new Map([
      ["ws", 2],
      ["", 4],
    ]),
  );
});

it("counts a linked checkout's work under its project", () => {
  const linked = { id: "chat_b", title: "Build", folder: "/worktrees/b", project: "/repo" };
  const report = usageReport({ ...usage, chats: [linked] }, days, [workspace], "cost", undefined);

  expect([...report.folders]).toEqual([["ws", 4]]);
});

it("counts cached tokens and includes the final partial week in the 90-day range", () => {
  const period = usageDays(new Date(2026, 0, 3).getTime(), 90);
  const report = usageReport(usage, period, [workspace], "tokens", undefined);
  expect(report.tokens).toBe(56);
  expect(report.bars).toHaveLength(13);
  expect(report.bars.slice(-2).map((bar) => bar.total)).toEqual([47, 9]);
  expect(report.folders.get("ws")).toBe(48);
});
