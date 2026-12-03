import { expect, test } from "vitest";
import { asId } from "@nyte-ai/schema";
import type { Execution, HeadInfo, SessionId } from "@nyte-ai/sdk";
import { changePanes, focusFirst, noDrafts, showIn, splitRight } from "../../test/panes.ts";
import type { PaneChange } from "../../test/panes.ts";
import { initialWindow, reduce } from "../tabs/model.ts";
import type { WindowAction, WindowState } from "../tabs/model.ts";
import { chatsFor, COMPLETED, sessionRow } from "../../test/view-fixtures.ts";
import { expose, viewedChat } from "./exposure.ts";
import type { WindowView } from "./exposure.ts";
import { reduceTrays } from "./tray.ts";
import type { TrayView } from "./tray.ts";

const left = asId<"session">("left");

const right = asId<"session">("right");

const agent = asId<"session">("agent");

const behind = asId<"session">("behind");

const showsAgent: TrayView = { kind: "detail", sessionId: agent };

function unreadHeads(execution: Execution = COMPLETED, working = 0): readonly HeadInfo[] {
  return [
    {
      name: asId<"head">("main"),
      tip: { kind: "commit", id: asId<"commit">("tip") },
      stack: null,
      execution,
      unread: true,
      background: { working, waiting: 0 },
    },
  ];
}

let lastId = 1;

function nextId(): string {
  lastId += 1;

  return `t${String(lastId)}`;
}

function run(actions: readonly WindowAction[], state = initialWindow("t1", nextId)): WindowState {
  return actions.reduce((current, action) => reduce(current, action, nextId, noDrafts), state);
}

function open(sessionId: SessionId): WindowAction {
  return { kind: "open", place: { kind: "session", sessionId }, target: "permanent" };
}

function pane(state: WindowState, change: PaneChange): WindowState {
  return run([changePanes(state, change)], state);
}

function view(tabs: WindowState, change: Partial<WindowView> = {}): WindowView {
  return {
    tabs,
    trays: new Map(),
    sides: new Map(),
    side: undefined,
    settings: false,
    covered: false,
    focused: true,
    chats: new Map(),
    ...change,
  };
}

function sorted(chats: ReadonlySet<SessionId>): readonly SessionId[] {
  return [...chats].toSorted();
}

const single = run([open(behind), open(left)]);

const split = pane(pane(single, splitRight), showIn({ kind: "session", sessionId: right }));

test("a single pane shows its chat and nothing in another tab", () => {
  expect(expose(view(single))).toMatchObject({ shown: new Set([left]), looking: new Set([left]) });
});

test("an unread chat stays unread everywhere except while someone is looking at it", () => {
  const chats = chatsFor([
    sessionRow("left", { heads: unreadHeads() }),
    sessionRow("behind", { heads: unreadHeads() }),
  ]);

  expect(sorted(expose(view(single, { chats })).unread)).toEqual([behind]);
  expect(sorted(expose(view(single, { chats, focused: false })).unread)).toEqual([behind, left]);
});

test("a completed or failed run past the read mark leaves a chat unread, and a coordinator only once its agents finish", () => {
  const stopped: Execution = {
    kind: "idle",
    lastRun: { id: asId<"run">("run"), end: { kind: "stopped" }, endedAt: 2 },
  };

  const failed: Execution = {
    kind: "idle",
    lastRun: {
      id: asId<"run">("run"),
      end: { kind: "failed", failure: { class: "provider", message: "Rate limited." } },
      endedAt: 2,
    },
  };

  const live: Execution = {
    kind: "live",
    run: {
      id: asId<"run">("run"),
      head: asId<"head">("main"),
      startedAt: 1,
      attempt: 1,
      origin: { kind: "input", message: asId<"message">("m") },
    },
    phase: "responding",
    stopping: false,
  };

  const delegating = sessionRow("delegating", { heads: unreadHeads(COMPLETED, 1) });

  const chats = chatsFor([
    sessionRow("completed", { heads: unreadHeads() }),
    sessionRow("stopped", { heads: unreadHeads(stopped) }),
    sessionRow("failed", { heads: unreadHeads(failed) }),
    delegating,
    sessionRow("working", { heads: unreadHeads(live) }),
    sessionRow("child", { parent: delegating.id }, live),
    sessionRow("lead", { project: asId("p"), heads: unreadHeads(COMPLETED, 1) }),
    sessionRow("seen"),
  ]);

  expect(sorted(expose(view(initialWindow("t1", nextId), { chats })).unread)).toEqual([
    asId<"session">("completed"),
    delegating.id,
    asId<"session">("failed"),
  ]);
});

test("the Side Chat tab's chat is shown and looked at exactly while the tab is on show", () => {
  const side = asId<"session">("side");
  const older = asId<"session">("older");
  const onShow = { parent: left, newest: side };

  const beside = expose(view(split, { side: onShow }));

  expect(sorted(beside.shown), "nothing chosen draws the newest side chat").toEqual([
    left,
    right,
    side,
  ]);
  expect(sorted(beside.looking)).toEqual([left, right, side]);

  const chosen = expose(
    view(split, { side: onShow, sides: new Map([[left, { kind: "chat", id: older }]]) }),
  );

  expect(sorted(chosen.looking), "a chosen side chat is drawn over the newest").toEqual([
    left,
    older,
    right,
  ]);

  const question = expose(
    view(split, {
      side: onShow,
      sides: new Map([[left, { kind: "new", id: "question", error: null, question: "" }]]),
    }),
  );

  expect(sorted(question.shown), "a first question draws no chat").toEqual([left, right]);

  const offShow = expose(view(split, { sides: new Map([[left, { kind: "chat", id: side }]]) }));

  expect(sorted(offShow.shown), "a tab that isn't on show draws nothing").toEqual([left, right]);
  expect(sorted(offShow.looking)).toEqual([left, right]);

  const maximized = expose(view(split, { covered: true, side: onShow }));

  expect(sorted(maximized.shown)).toEqual([left, right, side]);
  expect(sorted(maximized.looking), "over the chat, the side chat is what's on screen").toEqual([
    side,
  ]);
  expect(expose(view(split, { focused: false, side: onShow })).looking.size).toBe(0);
});

test("both panes of a split are looked at, whichever has focus", () => {
  const exposure = expose(view(pane(split, focusFirst)));

  expect(sorted(exposure.shown)).toEqual([left, right]);
  expect(sorted(exposure.looking)).toEqual([left, right]);
});

test("a tray's agent is looked at instead of the chat it covers", () => {
  const exposure = expose(view(split, { trays: new Map([[left, showsAgent]]) }));

  expect(sorted(exposure.shown)).toEqual([agent, left, right]);
  expect(sorted(exposure.looking)).toEqual([agent, right]);

  const hidden = expose(view(split, { trays: new Map([[behind, showsAgent]]) }));

  expect(hidden.shown.has(agent), "a tray in a tab not on screen shows nothing").toBe(false);
});

test("each chat has one tray view, and only an open agent covers the chat under it", () => {
  const listed = reduceTrays(
    { views: new Map(), cleared: new Map() },
    { kind: "tray", parent: left, view: { kind: "list", openedOver: [agent] } },
  );

  const detail = reduceTrays(listed, { kind: "tray", parent: left, view: showsAgent });

  const terminals = reduceTrays(detail, {
    kind: "tray",
    parent: left,
    view: { kind: "terminals", openedOver: [] },
  });

  const cleared = reduceTrays(terminals, { kind: "clear", parent: left, tasks: [agent] });

  expect(sorted(expose(view(split, { trays: listed.views })).looking)).toEqual([left, right]);
  expect(sorted(expose(view(split, { trays: detail.views })).looking)).toEqual([agent, right]);
  expect(detail.views.get(left), "an agent replaces the list it was opened from").toBe(showsAgent);
  expect(sorted(expose(view(split, { trays: terminals.views })).shown)).toEqual([left, right]);
  expect(cleared.views, "clearing finished tasks leaves the open tray alone").toBe(terminals.views);
  expect([...(cleared.cleared.get(left) ?? [])]).toEqual([agent]);
  expect(
    reduceTrays(terminals, { kind: "tray", parent: left, view: { kind: "closed" } }).views.size,
  ).toBe(0);
});

test("a maximized workbench or an unfocused window keeps chats shown but not looked at", () => {
  for (const change of [{ covered: true }, { focused: false }]) {
    const exposure = expose(view(split, { ...change, trays: new Map([[left, showsAgent]]) }));

    expect(sorted(exposure.shown)).toEqual([agent, left, right]);
    expect(exposure.looking.size).toBe(0);
  }
});

test("a page or settings leaves no chat on screen, even with the chat tab kept underneath", () => {
  const page = run(
    [
      {
        kind: "open",
        place: { kind: "customize", section: undefined, sessionId: undefined },
        target: "permanent",
      },
    ],
    single,
  );

  for (const exposure of [expose(view(page)), expose(view(single, { settings: true }))]) {
    expect(exposure.shown.size).toBe(0);
    expect(exposure.looking.size).toBe(0);
  }
});

test.each<{
  readonly name: string;
  readonly view: WindowView;
  readonly viewed: SessionId | null;
  readonly shown: readonly SessionId[];
}>([
  {
    name: "a single pane: the chat it shows",
    view: view(single),
    viewed: left,
    shown: [left],
  },
  {
    name: "a split: only the focused pane's chat, where every pane is shown",
    view: view(pane(split, focusFirst)),
    viewed: left,
    shown: [left, right],
  },
  {
    name: "Settings over the chat: still the chat, where nothing is shown",
    view: view(single, { settings: true }),
    viewed: left,
    shown: [],
  },
])("the chat main hears this window views: $name", (row) => {
  expect([viewedChat(row.view.tabs), sorted(expose(row.view).shown)]).toEqual([
    row.viewed,
    row.shown,
  ]);
});
