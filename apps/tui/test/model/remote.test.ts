import { expect, test } from "bun:test";
import type { ConnectionState } from "@nyte-ai/sdk/connect";
import type { Msg } from "../../src/model/msg.ts";
import { offered } from "../../src/model/dialogs.ts";
import { reduce } from "../../src/model/reduce.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import { initialState } from "../../src/model/state.ts";
import type { State } from "../../src/model/state.ts";
import type { Effect } from "../../src/model/effect.ts";

const CHAT = "chat_00000000-0000-7000-8000-000000000001";
const LINK =
  "nyte://pair?address=https%3A%2F%2Fstudio.tail.ts.net&name=studio&server=srv_1&token=t";

const UNPAIRED: ConnectionState = {
  kind: "refused",
  reason: "unpaired",
  message: "server.version is only for the server's owner",
};

const OPEN: ConnectionState = {
  kind: "open",
  server: {
    version: "0.4.0",
    build: "b",
    schema: "s",
    id: "srv_1",
    name: "studio",
    home: "/Users/studio",
  },
  sameSchema: true,
};

function start(host: string | null): State {
  return initialState({
    cwd: "/Users/aria/code/api",
    chat: CHAT,
    created: false,
    resumeLatest: false,
    model: null,
    thinking: null,
    browser: "host",
    host,
  });
}

function play(state: State, ...msgs: readonly Msg[]): { state: State; effects: readonly Effect[] } {
  const effects: Effect[] = [];
  let current = state;

  for (const msg of msgs) {
    const step = reduce(current, msg);
    current = step.state;
    effects.push(...step.effects);
  }

  return { state: current, effects };
}

test("an unpaired Mac is asked for a pairing link, and Esc quits since nothing else works", () => {
  const { state } = play(start("studio"), { kind: "connection", state: UNPAIRED });
  const screen = deriveScreen(state);

  expect(screen.dialog).toMatchObject({
    kind: "prompt",
    title: "Pair this Mac",
    placeholder: "nyte://pair?…",
  });
  expect(screen.dialog?.status).toContain("studio only works with devices paired with it");
  expect(screen.connection).toEqual({ text: "This Mac isn't paired with studio", tone: "warning" });
  expect(play(state, { kind: "close" }).effects).toContainEqual({ kind: "exit", code: 0 });
});

test("a pasted link asks to pair, shows the code to compare, and a refusal comes back with why", () => {
  const asked = play(
    start("studio"),
    { kind: "connection", state: UNPAIRED },
    { kind: "typed", text: LINK },
    { kind: "accept" },
  );

  expect(asked.effects).toContainEqual({ kind: "join", link: LINK });
  expect(asked.state.dialog).toEqual({ kind: "joining", host: null, code: null });

  const waiting = play(
    asked.state,
    { kind: "join-host", name: "studio" },
    { kind: "join-code", code: "482913" },
  );

  expect(deriveScreen(waiting.state).dialog).toMatchObject({
    kind: "wait",
    title: "Pair with studio",
    status: "This Mac shows 482 913. Confirm it on studio, and only if studio shows the same.",
  });

  const failed = play(waiting.state, { kind: "join-failed", text: "studio turned this Mac away." });

  expect(deriveScreen(failed.state).dialog?.status).toStartWith("studio turned this Mac away.");

  const cancelled = play(waiting.state, { kind: "close" });

  expect(cancelled.effects).toContainEqual({ kind: "join-cancel" });
  expect(cancelled.state.dialog).toMatchObject({ kind: "prompt", purpose: { kind: "pair-link" } });
});

test("a remote TUI settles its folder on studio before it watches git or starts a chat there", () => {
  const blank = play(start("studio"), { kind: "blank", chat: CHAT });

  expect(blank.effects.some((effect) => effect.kind === "watch-git")).toBe(false);

  const early = play(
    blank.state,
    { kind: "draft", text: "hi", cursor: 2 },
    { kind: "submit", delivery: "steer" },
  );

  expect(early.effects.some((effect) => effect.kind === "send")).toBe(false);
  expect(early.state.notice?.text).toContain("Still connecting to studio");

  const connected = play(blank.state, { kind: "connection", state: OPEN });

  expect(connected.effects).toContainEqual({
    kind: "resolve-folder",
    cwd: "/Users/aria/code/api",
    serverHome: "/Users/studio",
  });

  const resolved = play(
    { ...connected.state, notice: early.state.notice },
    { kind: "folder-resolved", folder: "/Users/studio/code/api" },
  );

  expect(resolved.state.cwd).toBe("/Users/studio/code/api");
  expect(resolved.state.notice).toBeNull();
  expect(resolved.effects).toContainEqual({ kind: "watch-git", folder: "/Users/studio/code/api" });

  const sent = play(
    resolved.state,
    { kind: "draft", text: "hi", cursor: 2 },
    { kind: "submit", delivery: "steer" },
  );

  expect(sent.effects).toContainEqual(
    expect.objectContaining({
      kind: "send",
      create: expect.objectContaining({ folder: "/Users/studio/code/api" }),
    }),
  );
});

test("the server's own TUI starts in its folder at once and keeps its connection words", () => {
  const local = play(
    start(null),
    { kind: "blank", chat: CHAT },
    { kind: "connection", state: OPEN },
  );

  expect(local.effects).toContainEqual({ kind: "watch-git", folder: "/Users/aria/code/api" });
  expect(local.effects.some((effect) => effect.kind === "resolve-folder")).toBe(false);
  expect(offered(local.state, "remote")).toBe(true);
  expect(offered(start("studio"), "remote")).toBe(false);
});

test("another version names the Mac to update, not a restart that would hit this Mac", () => {
  const behind: ConnectionState = { ...OPEN, sameSchema: false };

  expect(
    deriveScreen(play(start("studio"), { kind: "connection", state: behind }).state).connection
      ?.text,
  ).toBe("studio runs another version of Nyte. Update the Mac that's behind so they match.");
  expect(
    deriveScreen(play(start(null), { kind: "connection", state: behind }).state).connection?.text,
  ).toBe("studio runs another version: nyte server restart");
});

test("c copies the pairing link for a device that can't scan", () => {
  const remote = play(start(null), { kind: "open", dialog: "remote" });
  const opened = play(
    {
      ...remote.state,
      remote: {
        enabled: true,
        state: "running",
        hostname: "studio",
        address: "https://studio.tail.ts.net",
        https: "available",
      },
    },
    { kind: "accept" },
    { kind: "pair-opened", qr: ["101"], link: LINK },
  );

  expect(deriveScreen(opened.state).dialog?.hint).toBe("c copy the link · esc withdraw the code");

  const copied = play(opened.state, { kind: "key", key: "c" });

  expect(copied.effects).toContainEqual({ kind: "copy", text: LINK });
  expect(copied.state.notice?.text).toBe("Copied the pairing link.");
});

test("Paired devices lists who can use the server and removes one", () => {
  const remote = {
    ...start(null),
    remote: {
      enabled: true,
      state: "running" as const,
      hostname: "studio",
      address: "https://studio.tail.ts.net",
      https: "available" as const,
    },
  };
  const paired = play(
    remote,
    {
      kind: "pairing",
      pairing: {
        devices: [
          {
            key: "nodekey:1",
            name: "Aria's MacBook Air",
            login: "aria@example.com",
            paired_at: "2026-12-13T10:00:00Z",
            connected: 1,
          },
        ],
      },
    },
    { kind: "open", dialog: "remote" },
  );
  const items = deriveScreen(paired.state).dialog;

  expect(items?.kind === "list" && items.items.find((item) => item.id === "devices")?.detail).toBe(
    "1 paired",
  );

  const index =
    items?.kind === "list" ? items.items.findIndex((item) => item.id === "devices") : -1;
  const listed = play(paired.state, { kind: "move", by: index }, { kind: "accept" });
  const devices = deriveScreen(listed.state).dialog;

  expect(devices).toMatchObject({ kind: "list", title: "Paired devices" });
  expect(devices?.kind === "list" && devices.items[0]).toMatchObject({
    label: "Aria's MacBook Air",
    detail: "aria@example.com · connected now",
  });

  const removed = play(listed.state, { kind: "accept" });

  expect(removed.effects).toContainEqual(
    expect.objectContaining({
      kind: "call",
      method: "server.pairing.remove",
      params: { device: "nodekey:1" },
    }),
  );
  expect(play(listed.state, { kind: "close" }).state.dialog).toMatchObject({
    kind: "list",
    purpose: { kind: "remote" },
    filter: null,
  });
});

test("a sign-in page opens once, not again when the step is sent again after a reconnect or wait step", () => {
  const open = {
    type: "open" as const,
    url: "https://claude.ai/oauth?redirect_uri=http%3A%2F%2Flocalhost%3A53692",
  };
  const signing = play(start(null), {
    kind: "login-started",
    id: "login_1",
    provider: "anthropic",
  });
  const first = play(signing.state, { kind: "login-step", id: "login_1", step: open });
  const waited = play(first.state, {
    kind: "login-step",
    id: "login_1",
    step: { type: "waiting", message: "Waiting for callback" },
  });
  const again = play(waited.state, { kind: "login-step", id: "login_1", step: open });

  expect(first.effects.filter((effect) => effect.kind === "open-url")).toHaveLength(1);
  expect(again.effects.filter((effect) => effect.kind === "open-url")).toHaveLength(0);
});

test("send-refused restores the draft and reports the reason", () => {
  const refused = play(start("studio"), {
    kind: "send-refused",
    chat: CHAT,
    text: "look at /tmp/huge.mov",
    reason: "huge.mov is over 100 MB, so it can't be sent.",
  });

  expect(refused.state.draft).toBe("look at /tmp/huge.mov");
  expect(refused.state.notice?.text).toContain("over 100 MB");
});

test("chat-created follows only the active chat", () => {
  const otherChat = "chat_00000000-0000-7000-8000-000000000002";

  expect(play(start("studio"), { kind: "chat-created", chat: otherChat }).effects).toEqual([]);
  expect(play(start("studio"), { kind: "chat-created", chat: CHAT }).effects).toContainEqual({
    kind: "follow",
    chat: CHAT,
  });
});

test("a new chat is created on the server's default as its own model, unless one was picked", () => {
  const fallback = { provider: "anthropic", id: "opus" };
  const picked = { provider: "openai", id: "gpt" };
  const ready = play(
    start(null),
    { kind: "connection", state: OPEN },
    {
      kind: "models",
      view: {
        connected: true,
        disabled: [],
        default: { model: fallback, thinking: "high" },
        listings: [],
        providers: [],
      },
    },
  ).state;
  const created = (state: State): unknown =>
    play(state, { kind: "draft", text: "hi", cursor: 2 }, { kind: "submit", delivery: "steer" })
      .effects.filter((effect) => effect.kind === "send")
      .map((effect) => effect.create);

  expect(created(ready)).toEqual([{ folder: ready.cwd, model: fallback, thinking: "high" }]);
  expect(created({ ...ready, model: picked })).toEqual([
    { folder: ready.cwd, model: picked, thinking: null },
  ]);
});

function stopped(chat: string, withdrawn: readonly { id: string; text: string }[]): Msg {
  return {
    kind: "replied",
    method: "runs.stop",
    params: { chat, run: "run_a" },
    reply: null,
    result: { withdrawn: [...withdrawn] },
  };
}

test("a Stop that took the message back puts it ahead of what was typed since, and in this chat only", () => {
  const fix = [{ id: "entry_a", text: "fix the loop" }];
  const typed = play(start("studio"), { kind: "draft", text: "and the retry", cursor: 13 }).state;
  const back = play(typed, stopped(CHAT, fix));

  expect(back.state.draft).toBe("fix the loop\n\nand the retry");
  expect(back.effects).toContainEqual({
    kind: "composer",
    op: { kind: "set", text: "fix the loop\n\nand the retry", cursor: 27 },
  });
  expect(play(typed, stopped("chat_00000000-0000-7000-8000-000000000002", fix)).state.draft).toBe(
    "and the retry",
  );
  expect(play(typed, stopped(CHAT, [])).effects).toEqual([]);
});
