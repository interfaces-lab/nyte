import { expect, it } from "vitest";
import type { ChatsRow } from "@nyte-ai/sdk/server";
import type { TaskState } from "@nyte-ai/sdk/view";
import {
  byAttention,
  folderGroups,
  inboxItems,
  NO_FOLDER_KEY,
} from "../src/inbox/folder-groups.ts";

const folders = [
  { id: "ws_app", path: "/repo/app", name: "app" },
  { id: "ws_site", path: "/repo/site", name: "site" },
  { id: "ws_empty", path: "/repo/empty", name: "empty" },
];

function row(id: string, minute: number, extra: Partial<ChatsRow> = {}): ChatsRow {
  const at = new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

  return { id, title: id, created_at: at, updated_at: at, sequence: "1", ...extra };
}

function marking(states: Record<string, TaskState>) {
  return (chat: ChatsRow): TaskState => states[chat.id] ?? "done";
}

it("orders a folder by pins, then what needs attention, then time", () => {
  const rows = [
    row("old", 1),
    row("new", 9),
    row("pinned", 2, { pinned: true }),
    row("failed", 3),
    row("working", 4),
    row("retrying", 8),
    row("background", 6),
    row("waiting", 5),
    row("pinned-working", 7, { pinned: true }),
  ];
  const marks = marking({
    failed: "failed",
    working: "working",
    retrying: "retrying",
    background: "background",
    waiting: "waiting",
    "pinned-working": "working",
  });

  expect(byAttention(rows, marks).map((chat) => chat.id)).toEqual([
    "pinned-working",
    "pinned",
    "waiting",
    "retrying",
    "background",
    "working",
    "failed",
    "new",
    "old",
  ]);
});

it("groups chats by folder in the host's order, with the rest last", () => {
  const rows = [
    row("loose", 9),
    row("site-a", 8, { folder: "/repo/site/docs" }),
    row("app-a", 1, { folder: "/repo/app" }),
    row("elsewhere", 3, { folder: "/tmp/scratch" }),
    row("app-b", 5, { project: "/repo/app", folder: "/repo/site" }),
  ];
  const groups = folderGroups(rows, folders, marking({}));

  expect(groups.map((group) => [group.key, group.name, group.rows.map((chat) => chat.id)])).toEqual(
    [
      ["ws_app", "app", ["app-b", "app-a"]],
      ["ws_site", "site", ["site-a"]],
      [NO_FOLDER_KEY, "No folder", ["loose", "elsewhere"]],
    ],
  );
  expect(groups.map((group) => group.workspace)).toEqual(["ws_app", "ws_site", undefined]);
});

it("lifts pinned chats out of their folders into a group above them", () => {
  const rows = [
    row("app-a", 9, { folder: "/repo/app" }),
    row("app-pinned", 1, { folder: "/repo/app", pinned: true }),
    row("site-pinned", 2, { folder: "/repo/site", pinned: true }),
  ];

  expect(
    folderGroups(rows, folders, marking({})).map((group) => [
      group.name,
      group.rows.map((chat) => chat.id),
    ]),
  ).toEqual([
    ["Pinned", ["site-pinned", "app-pinned"]],
    ["app", ["app-a"]],
  ]);
});

it("lists a header for each folder and rows only for the open ones", () => {
  const rows = [
    row("app-a", 1, { folder: "/repo/app" }),
    row("app-b", 2, { folder: "/repo/app" }),
    row("site-a", 3, { folder: "/repo/site" }),
  ];
  const groups = folderGroups(rows, folders, marking({}));

  expect(
    inboxItems(groups).map((item) =>
      item.kind === "folder"
        ? `${item.key} ${item.first ? "first" : "next"}`
        : `${item.key} ${item.first ? "top" : ""}${item.last ? "bottom" : ""}`,
    ),
  ).toEqual([
    "folder/ws_app first",
    "app-b top",
    "app-a bottom",
    "folder/ws_site next",
    "site-a topbottom",
  ]);
  expect(
    inboxItems(groups, new Set(["ws_app"])).map((item) => [
      item.key,
      item.kind === "folder" && item.folded,
    ]),
  ).toEqual([
    ["folder/ws_app", true],
    ["folder/ws_site", false],
    ["site-a", false],
  ]);
});
