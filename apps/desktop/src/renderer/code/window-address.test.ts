import { expect, test } from "vitest";
import { codeWindowUrl, keepCodeWindowPlace } from "./window-address.ts";

const OPENED =
  "http://127.0.0.1:4100/code.html?folder=%2Fwork%2Frepo&tab=%7B%22kind%22%3A%22file%22%2C%22path%22%3A%22a.ts%22%7D&chat=chat_1";

function read(href: string) {
  const url = new URL(href);
  const tab = url.searchParams.get("tab");

  return {
    folder: url.searchParams.get("folder"),
    tab: tab === null ? null : JSON.parse(tab),
    chat: url.searchParams.get("chat"),
  };
}

test("the address follows the tab in front, without the line it was opened at", () => {
  expect(
    read(
      codeWindowUrl(OPENED, {
        folder: "/work/repo",
        tab: { kind: "file", path: "src/b.ts", line: 12, preview: true },
      }),
    ),
  ).toEqual({ folder: "/work/repo", tab: { kind: "file", path: "src/b.ts" }, chat: "chat_1" });
  expect(
    read(
      codeWindowUrl(OPENED, {
        folder: "/work/repo",
        tab: { kind: "diff", path: "src/b.ts", style: "split" },
      }),
    ).tab,
  ).toEqual({ kind: "diff", path: "src/b.ts", style: "split" });
  expect(read(codeWindowUrl(OPENED, { folder: "/work/repo", tab: undefined })).tab).toBeNull();
});

test("a move to another folder leaves the first folder's tab and chat behind", () => {
  expect(read(codeWindowUrl(OPENED, { folder: "/work/other", tab: undefined }))).toEqual({
    folder: "/work/other",
    tab: null,
    chat: null,
  });
});

test("the window's address changes only when what it shows does", () => {
  const replaced: string[] = [];
  const history = {
    state: { kept: true },
    replaceState: (_state: unknown, _unused: string, url?: string | URL | null) =>
      void replaced.push(String(url)),
  };
  const place = { folder: "/work/repo", tab: { kind: "file", path: "a.ts" } } as const;

  keepCodeWindowPlace(place, { href: codeWindowUrl(OPENED, place) }, history);
  expect(replaced).toEqual([]);

  keepCodeWindowPlace({ folder: "/work/other", tab: undefined }, { href: OPENED }, history);
  expect(replaced.map((url) => read(url).folder)).toEqual(["/work/other"]);
});
