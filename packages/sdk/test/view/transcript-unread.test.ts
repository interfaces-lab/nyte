import { expect, test } from "vitest";
import { firstUnread, observeVisit } from "../../src/view/transcript-unread.ts";
import type { Reply } from "../../src/view/transcript-unread.ts";

function reply(at: number): Reply {
  return { id: `r${String(at)}`, at, row: `response:r${String(at)}` };
}

const read = [reply(10), reply(20)];

function play(
  boundary: number | null,
  replies: readonly Reply[],
  ...active: readonly boolean[]
): number | null {
  return active.reduce((current, looking) => observeVisit(current, looking, replies), boundary);
}

test("replies the reader watches arrive get no divider, and ones that arrive while the window is away do", () => {
  const watching = play(20, read, true);
  const arrived = [...read, reply(30)];

  expect(firstUnread(play(watching, arrived, true), arrived)).toBeUndefined();

  const left = play(watching, arrived, true, false);
  const later = [...arrived, reply(40), reply(50)];

  expect(firstUnread(play(left, later, true), later)).toEqual(reply(40));
});
