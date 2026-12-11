import { expect, test } from "bun:test";
import type { Unsent } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import type { ModelsGlance, ModelsView } from "@nyte-ai/sdk/server";
import type { Effect } from "../../src/model/effect.ts";
import type { Msg } from "../../src/model/msg.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import type { State } from "../../src/model/state.ts";
import {
  answered,
  asks,
  change,
  CHAT,
  chatEvent,
  chatRow,
  entryId,
  fresh,
  play,
  RUN,
  run,
  step,
  turn,
} from "./fixture.ts";

const calls = (effects: readonly Effect[]) =>
  effects.flatMap((effect) => (effect.kind === "call" ? [[effect.method, effect.params]] : []));

const typing = (text: string) => ({ kind: "draft", text, cursor: text.length }) as const;

function idle(): State {
  return play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 2,
        runs: [run("completed")],
        turns: [answered(1, "hi", { entry: 2, text: "hello" })],
      }),
    ),
  ).state;
}

function running(): State {
  return play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 1,
        runs: [run("running")],
        turns: [turn(1, "go")],
      }),
    ),
  ).state;
}

test("the first message of a new chat creates it in the folder, with the model picked, then sends", () => {
  const { state, effects } = play(
    fresh({ model: { provider: "scripted", id: "scripted" }, thinking: "high" }),
    typing("  fix the build  "),
    { kind: "submit", delivery: "steer" },
  );

  expect(effects.find((effect) => effect.kind === "send")).toEqual({
    kind: "send",
    chat: CHAT,
    create: { folder: "/work", model: { provider: "scripted", id: "scripted" }, thinking: "high" },
    text: "fix the build",
    delivery: "steer",
  });
  expect(state.draft).toBe("");
});

const pending = (state: State) =>
  deriveScreen(state)
    .transcript.turns.filter((one) => one.key === "unsent")
    .flatMap((one) => one.blocks.map((block) => (block.kind === "user" ? block.text : "")));

const unsent = (number: number, text: string, state: "sending" | "sent"): Unsent => ({
  id: entryId(number),
  chat: CHAT,
  text,
  state,
});

test("a message shows as sending until the chat shows it, and is then discarded from the outbox", () => {
  const waiting = play(idle(), { kind: "outbox", unsent: [unsent(3, "and lint", "sending")] });

  expect(pending(waiting.state)).toEqual(["and lint"]);

  const sent = play(waiting.state, { kind: "outbox", unsent: [unsent(3, "and lint", "sent")] });

  expect(pending(sent.state)).toEqual(["and lint"]);
  expect(sent.effects).toEqual([]);

  const shown = play(
    sent.state,
    chatEvent(
      change({
        head: 3,
        runs: [run("completed"), run("queued")],
        turns: [answered(1, "hi", { entry: 2, text: "hello" }), turn(3, "and lint")],
      }),
    ),
  );

  expect(pending(shown.state)).toEqual([]);
  expect(shown.effects).toContainEqual({ kind: "discard", ids: [entryId(3)] });
});

test("a message sent before the chat was left is discarded, since that chat no longer shows", () => {
  const sent = play(idle(), { kind: "outbox", unsent: [unsent(3, "and lint", "sent")] }).state;

  expect(
    play(sent, { kind: "blank", chat: "chat_00000000-0000-0000-0000-000000000009" }).effects,
  ).toContainEqual({
    kind: "discard",
    ids: [entryId(3)],
  });
});

test("a chat the server has is sent to without creating it, and Ctrl+Enter queues", () => {
  const { effects } = play(running(), typing("and then lint"), {
    kind: "submit",
    delivery: "queue",
  });

  expect(effects.find((effect) => effect.kind === "send")).toMatchObject({
    create: null,
    delivery: "queue",
  });
});

test("an empty message sends nothing", () => {
  expect(play(idle(), typing("   "), { kind: "submit", delivery: "steer" }).effects).toEqual([]);
});

test("a send the server refused puts the text back and says why", () => {
  const sent = play(idle(), typing("hello"), { kind: "submit", delivery: "steer" }).state;
  const refused: Unsent = {
    id: entryId(3),
    chat: CHAT,
    text: "hello",
    state: "refused",
    error: new ServerError("conflict", "The chat is held."),
  };
  const { state, effects } = play(sent, { kind: "outbox", unsent: [refused] });

  expect(state.draft).toBe("hello");
  expect(state.notice).toEqual({ tone: "error", text: "The chat is held." });
  expect(pending(state)).toEqual([]);
  expect(effects).toContainEqual({ kind: "discard", ids: [entryId(3)] });
  expect(effects).toContainEqual({
    kind: "composer",
    op: { kind: "set", text: "hello", cursor: 5 },
  });
});

test("Esc stops the run that is going, by its ID, and does nothing on an idle chat", () => {
  expect(calls(play(running(), { kind: "interrupt" }).effects)).toEqual([
    ["runs.stop", { chat: CHAT, run: RUN }],
  ]);
  expect(play(idle(), { kind: "interrupt" }).effects).toEqual([]);
});

test("Ctrl+C clears a message first and quits only when there is none", () => {
  const typed = play(idle(), typing("draft"));

  expect(play(typed.state, { kind: "cancel" }).state.draft).toBe("");
  expect(play(typed.state, { kind: "cancel" }).effects).not.toContainEqual({
    kind: "exit",
    code: 0,
  });
  expect(play(idle(), { kind: "cancel" }).effects).toEqual([{ kind: "exit", code: 0 }]);
});

const questionFor = (id: string, text: string): Msg => asks(id, text, [{ id: "a", label: "A" }]);

test("esc puts a question off without stopping the run, and ctrl+k brings it back", () => {
  const asked = play(running(), questionFor("question_1", "Ship it?")).state;

  expect(deriveScreen(asked).question?.question.msg).toBe("Ship it?");

  const later = play(asked, { kind: "interrupt" });

  expect(later.effects).toEqual([]);
  expect(deriveScreen(later.state).question).toBeNull();
  expect(calls(play(later.state, { kind: "interrupt" }).effects)).toEqual([
    ["runs.stop", { chat: CHAT, run: RUN }],
  ]);

  const palette = play(later.state, { kind: "open", dialog: "commands" }).state;
  const listed = deriveScreen(palette).dialog;

  expect(listed?.kind === "list" ? listed.items.map((item) => item.id) : []).toContain("question");
  expect(
    deriveScreen(play(later.state, questionFor("question_2", "And tag it?")).state).question
      ?.question.msg,
  ).toBe("And tag it?");

  const back = play(
    palette,
    { kind: "typed", text: "Answer the question" },
    { kind: "accept" },
  ).state;

  expect(deriveScreen(back).question?.question.msg).toBe("Ship it?");
});

test("Enter answers a question with the option picked, and typing steers instead", () => {
  const asked = play(
    running(),
    asks("question_1", "Which?", [
      { id: "a", label: "A" },
      { id: "b", label: "B" },
    ]),
  ).state;

  expect(deriveScreen(asked).choosing).toBe(true);
  expect(
    calls(play(asked, { kind: "move", by: 1 }, { kind: "submit", delivery: "steer" }).effects),
  ).toEqual([["activity.act", { id: "question_1", action: "b" }]]);

  const steered = play(asked, typing("neither"), { kind: "submit", delivery: "steer" }).effects;

  expect(calls(steered)).toEqual([]);
  expect(steered.find((effect) => effect.kind === "send")).toMatchObject({ text: "neither" });
});

test("a question without options is answered with what was typed", () => {
  const asked = play(running(), asks("question_1", "Name?")).state;

  expect(calls(play(asked, typing("Ada"), { kind: "submit", delivery: "steer" }).effects)).toEqual([
    ["activity.act", { id: "question_1", text: "Ada" }],
  ]);
});

test("editing a message sends it as an edit of that entry, and Esc gives the edit up", () => {
  const editing = play(idle(), { kind: "open", dialog: "messages" }, { kind: "accept" });

  expect(editing.state.editing).toBe(entryId(1));
  expect(editing.state.draft).toBe("hi");

  const sent = play(editing.state, typing("hi again"), { kind: "submit", delivery: "steer" });

  expect(sent.effects.find((effect) => effect.kind === "edit")).toMatchObject({
    chat: CHAT,
    entry: entryId(1),
    text: "hi again",
  });
  expect(play(editing.state, { kind: "interrupt" }).state).toMatchObject({
    editing: null,
    draft: "",
  });
});

test("a message the watch sent only the start of is read whole before it goes in the composer", () => {
  const cut = play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 1,
        runs: [run("completed")],
        turns: [turn(1, "the start", { clipped: 9000 })],
      }),
    ),
  ).state;
  const asked = play(cut, { kind: "edit-last" });

  expect(asked.state.editing).toBeNull();
  expect(asked.effects).toEqual([
    { kind: "read-entry", chat: CHAT, entry: entryId(1), purpose: "edit" },
  ]);

  const read = play(asked.state, {
    kind: "entry-read",
    chat: CHAT,
    purpose: "edit",
    entry: {
      id: entryId(1),
      number: 1,
      run: RUN,
      created_at: "2026-12-05T00:00:00Z",
      message: { role: "user", parts: [{ type: "text", text: "the start and the rest" }] },
    },
  });

  expect(read.state).toMatchObject({ editing: entryId(1), draft: "the start and the rest" });
});

test("the branch list reads the tree when it opens, and choosing a node continues the chat from it", () => {
  const opened = play(idle(), { kind: "open", dialog: "tree" });

  expect(opened.effects).toEqual([{ kind: "read-tree", chat: CHAT }]);
  expect(deriveScreen(opened.state).dialog?.status).toBe("Reading the branches…");

  const read = play(opened.state, {
    kind: "tree-read",
    chat: CHAT,
    tree: {
      head: entryId(4),
      nodes: [
        { id: entryId(1), role: "user", label: "hi", on_path: true },
        { id: entryId(2), parent: entryId(1), role: "assistant", label: "hello" },
        { id: entryId(3), parent: entryId(1), role: "assistant", label: "hey", on_path: true },
        { id: entryId(4), parent: entryId(3), role: "user", label: "and then", on_path: true },
      ],
    },
  }).state;
  const screen = deriveScreen(read);

  expect(screen.dialog?.kind === "list" ? screen.dialog.items : null).toEqual([
    { id: entryId(1), label: "● you: hi", tone: "foreground" },
    { id: entryId(2), label: "  ○ agent: hello", tone: "dim" },
    { id: entryId(3), label: "  ● agent: hey", tone: "foreground" },
    { id: entryId(4), label: "  ● you: and then", tone: "accent" },
  ]);
  expect(screen.dialog?.kind === "list" ? screen.dialog.selected : null).toBe(3);
  expect(calls(play(read, { kind: "typed", text: "hello" }, { kind: "accept" }).effects)).toEqual([
    ["chats.move", { chat: CHAT, entry: entryId(2) }],
  ]);
});

test("a run's changes are loaded between its two snapshots", () => {
  const changed = play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 2,
        turns: [answered(1, "edit", { entry: 2, text: "done" })],
        runs: [
          run("completed", {
            changes: {
              files: [{ path: "/work/a.txt", added: 1, removed: 0 }],
              added: 1,
              removed: 0,
              before: "tree-before",
              after: "tree-after",
            },
          }),
        ],
      }),
    ),
  ).state;

  const opened = play(changed, { kind: "open", dialog: "changes" });

  expect(opened.effects).toEqual([
    { kind: "load-changes", run: RUN, folder: "/work", old: "tree-before", new: "tree-after" },
  ]);

  const loaded = play(opened.state, {
    kind: "changes-loaded",
    run: RUN,
    files: [{ path: "a.txt", status: "modified", id: "1", added: 1, removed: 0 }],
  });

  expect(play(loaded.state, { kind: "accept" }).effects).toEqual([
    { kind: "load-patch", folder: "/work", old: "tree-before", new: "tree-after", path: "a.txt" },
  ]);
});

test("a run with a change card that hasn't ended can't be reviewed yet", () => {
  const going = play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 1,
        turns: [turn(1, "edit")],
        runs: [run("running", { changes: { files: [], added: 0, removed: 0 } })],
      }),
    ),
  ).state;

  const { state, effects } = play(going, { kind: "open", dialog: "changes" });

  expect(state.dialog).toBeNull();
  expect(effects).toEqual([]);
});

test("git keys stage what isn't staged, unstage what is, and commit through a prompt", () => {
  const withGit = play(idle(), {
    kind: "git-event",
    folder: "/work",
    event: {
      cursor: "1",
      snapshot: true,
      repository: { root: "/work", branch: "main" },
      files: [
        { path: "a.txt", status: "modified", worktree: "modified" },
        { path: "b.txt", status: "added", index: "added" },
      ],
      removed: [],
    },
  }).state;

  const opened = play(withGit, { kind: "open", dialog: "git" }).state;

  expect(calls(play(opened, { kind: "key", key: " " }).effects)).toEqual([
    ["git.stage", { folder: "/work", paths: ["a.txt"] }],
  ]);
  expect(calls(play(opened, { kind: "move", by: 1 }, { kind: "key", key: " " }).effects)).toEqual([
    ["git.unstage", { folder: "/work", paths: ["b.txt"] }],
  ]);
  expect(
    calls(
      play(opened, { kind: "key", key: "c" }, { kind: "typed", text: "Fix it" }, { kind: "accept" })
        .effects,
    ),
  ).toEqual([["git.commit", { folder: "/work", message: "Fix it" }]]);
  expect(play(opened, { kind: "key", key: "p" }).effects).toEqual([
    { kind: "push", folder: "/work" },
  ]);
  expect(deriveScreen(opened).powerline).toMatchObject({ workspace: "work", branch: "main" });
});

const GLANCE: ModelsGlance = { connected: true, default: {}, providers: [] };

const MODELS: ModelsView = {
  connected: true,
  default: {},
  listings: [{ model: { provider: "acme", id: "small" }, hidden: true }],
  providers: [
    {
      id: "acme",
      name: "Acme",
      configured: false,
      sign_in: [{ method: "api_key", name: "API key" }],
      accounts: [],
      models: [
        { id: "big", name: "Big", context_window: 1, max_tokens: 1, thinking: ["off", "high"] },
        { id: "small", name: "Small", context_window: 1, max_tokens: 1 },
      ],
    },
  ],
};

test("the catalog is read with the first glance, for the footer, and again when the picker opens or the glance changes under it", () => {
  expect(play(fresh(), { kind: "models", glance: GLANCE }).effects).toEqual([
    { kind: "list-models" },
  ]);

  const read = play(
    fresh(),
    { kind: "models", glance: GLANCE },
    { kind: "models-listed", catalog: MODELS },
  ).state;

  expect(play(read, { kind: "models", glance: GLANCE }).effects).toEqual([]);

  const opening = play(read, { kind: "open", dialog: "models" });

  expect(opening.effects).toEqual([{ kind: "list-models" }]);
  expect(deriveScreen(play(fresh(), { kind: "open", dialog: "models" }).state).dialog?.status).toBe(
    "Reading the models…",
  );
  expect(play(opening.state, { kind: "models", glance: GLANCE }).effects).toEqual([
    { kind: "list-models" },
  ]);
});

test("the model picker leaves hidden models out, and a pick applies to the chat not yet created", () => {
  const opened = play(
    fresh(),
    { kind: "models", glance: GLANCE },
    { kind: "open", dialog: "models" },
    { kind: "models-listed", catalog: MODELS },
  ).state;
  const screen = deriveScreen(opened);

  expect(
    screen.dialog?.kind === "list" ? screen.dialog.items.map((item) => item.id) : null,
  ).toEqual(["acme/big"]);
  expect(calls(play(opened, { kind: "key", key: "^d" }).effects)).toEqual([
    ["models.set_default", { model: { provider: "acme", id: "big" } }],
  ]);
  expect(play(opened, { kind: "key", key: "^s" }).effects).toEqual([
    {
      kind: "call",
      method: "models.set_listing",
      params: { model: { provider: "acme", id: "big" }, starred: true },
      done: null,
      next: { kind: "list-models" },
    },
  ]);

  const picked = play(opened, { kind: "accept" }).state;

  expect(picked.model).toEqual({ provider: "acme", id: "big" });
  expect(deriveScreen(picked).powerline.model).toBe("big");
});

test("a sign-in follows the provider's steps: paste is answered, done closes, Esc cancels", () => {
  const menu = play(
    fresh(),
    { kind: "open", dialog: "accounts" },
    { kind: "models-listed", catalog: MODELS },
    { kind: "accept" },
  );
  const started = play(menu.state, { kind: "accept" });

  expect(started.effects).toEqual([
    { kind: "login", provider: "acme", method: "api_key", browser: "host" },
  ]);

  const pasting = play(
    started.state,
    { kind: "login-started", id: "login_1", provider: "acme" },
    {
      kind: "login-step",
      id: "login_1",
      step: { type: "paste", message: "Enter the key", secret: true },
    },
  ).state;

  expect(deriveScreen(pasting).dialog).toMatchObject({
    kind: "prompt",
    secret: true,
    status: "Enter the key",
  });
  expect(deriveScreen(pasting).program).toMatchObject({ state: "blocked", kind: "auth" });
  expect(calls(play(pasting, { kind: "typed", text: "sk-1" }, { kind: "accept" }).effects)).toEqual(
    [["accounts.answer", { id: "login_1", value: "sk-1" }]],
  );
  expect(calls(play(pasting, { kind: "close" }).effects)).toEqual([
    ["accounts.cancel", { id: "login_1" }],
  ]);

  const done = play(pasting, { kind: "login-step", id: "login_1", step: { type: "done" } }).state;

  expect(done.dialog).toBeNull();
  expect(done.notice).toEqual({ tone: "ok", text: "Signed in to acme." });
});

test("a sign-in page opens by itself only when the browser is on the server's machine", () => {
  const open = {
    kind: "login-step",
    id: "login_1",
    step: { type: "open", url: "https://example.test/auth", code: "AB-12" },
  } as const;
  const at = (browser: "host" | "elsewhere") =>
    play(fresh({ browser }), { kind: "login-started", id: "login_1", provider: "acme" }, open);

  expect(at("host").effects).toEqual([{ kind: "open-url", url: "https://example.test/auth" }]);
  expect(at("elsewhere").effects).toEqual([]);
  expect(deriveScreen(at("elsewhere").state).dialog?.status).toContain("Code: AB-12");
  expect(play(at("elsewhere").state, { kind: "key", key: "c" }).effects).toEqual([
    { kind: "copy", text: "https://example.test/auth" },
  ]);
});

test("--resume opens the newest chat that isn't a delegated one, once the list arrives", () => {
  const { state, effects } = play(fresh({ resumeLatest: true }), {
    kind: "chats-event",
    event: {
      chats: [
        chatRow("older", "9"),
        chatRow("child", "30", { parent: CHAT }),
        chatRow("newer", "12"),
      ],
    },
  });

  expect(state.chat).toEqual({ id: "chat_newer", created: true, view: null });
  expect(effects).toEqual([{ kind: "follow", chat: "chat_newer" }]);
});

test("the chat list replaces with each watch snapshot, newest sequence first, and pages older chats", () => {
  const listed = play(fresh(), {
    kind: "chats-event",
    event: {
      more: true,
      chats: [chatRow("b", "10"), chatRow("a", "9", { status: "running", waiting: 2 })],
    },
  }).state;
  const changed = play(
    listed,
    { kind: "chats-event", event: { more: true, chats: [chatRow("b", "10"), chatRow("a", "11")] } },
    {
      kind: "activity",
      records: [{ id: "chat_a/question_1", app: "agent", state: "blocked", chat: "chat_a" }],
    },
  ).state;

  expect(changed.chats.map((row) => row.id)).toEqual(["chat_a", "chat_b"]);
  expect(changed.chatsMore).toBe(true);

  const opened = play(changed, { kind: "open", dialog: "chats" }).state;
  const screen = deriveScreen(opened);

  expect(screen.dialog?.kind === "list" ? screen.dialog.items : null).toEqual([
    { id: "chat_a", label: "a", detail: "asking", tone: "warning" },
    { id: "chat_b", label: "b", detail: "", tone: "foreground" },
    { id: "older", label: "Load older chats", tone: "dim" },
  ]);

  const older = play(opened, { kind: "move", by: -1 }, { kind: "accept" });

  expect(older.effects).toEqual([
    { kind: "load-chats", before: { sequence: "10", chat: "chat_b" } },
  ]);

  const paged = play(older.state, {
    kind: "chats-listed",
    page: { chats: [chatRow("b", "10"), chatRow("old", "8")] },
  }).state;

  expect(paged.chats.map((row) => row.id)).toEqual(["chat_a", "chat_b", "chat_old"]);
  expect(paged.chatsMore).toBe(false);
  expect(
    play(paged, {
      kind: "chats-event",
      event: { chats: [chatRow("z", "100")] },
    }).state.chats.map((row) => row.id),
  ).toEqual(["chat_z"]);
});

test("chats.watch snapshots handle archive, unarchive, delete, and busy subagents by whole replacement", () => {
  const withSub = play(fresh(), {
    kind: "chats-event",
    event: {
      more: true,
      chats: [
        chatRow("a", "10"),
        chatRow("b", "20"),
        chatRow("sub", "25", { parent: "chat_b", status: "running" }),
      ],
    },
  }).state;
  const dialog = deriveScreen(play(withSub, { kind: "open", dialog: "chats" }).state).dialog;

  expect(withSub.chats.map((row) => row.id)).toEqual(["chat_sub", "chat_b", "chat_a"]);
  expect(dialog?.kind === "list" ? dialog.items[0] : null).toEqual({
    id: "chat_sub",
    label: "↳ sub",
    detail: "running",
    tone: "running",
  });

  const archived = play(withSub, {
    kind: "chats-event",
    event: { chats: [chatRow("a", "10")] },
  }).state;
  const unarchived = play(archived, {
    kind: "chats-event",
    event: { chats: [chatRow("a", "10"), chatRow("b", "30")] },
  }).state;
  const deleted = play(unarchived, {
    kind: "chats-event",
    event: { chats: [chatRow("b", "30")] },
  }).state;
  const paged = play(deleted, {
    kind: "chats-listed",
    page: { chats: [chatRow("old", "5")] },
  }).state;
  const replaced = play(paged, {
    kind: "chats-event",
    event: { more: true, chats: [chatRow("b", "30"), chatRow("c", "35")] },
  }).state;

  expect(archived.chats.map((row) => row.id)).toEqual(["chat_a"]);
  expect(unarchived.chats.map((row) => row.id)).toEqual(["chat_b", "chat_a"]);
  expect(deleted.chats.map((row) => row.id)).toEqual(["chat_b"]);
  expect(paged.chats.map((row) => row.id)).toEqual(["chat_b", "chat_old"]);
  expect(replaced.chats.map((row) => row.id)).toEqual(["chat_c", "chat_b"]);
  expect(replaced.chatsMore).toBe(true);
});

test("every turn's work is read and the latest followed; ctrl+o only expands the output", () => {
  const two = play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 3,
        runs: [run("running")],
        turns: [answered(1, "one", { entry: 2, text: "ok" }), turn(3, "two")],
      }),
    ),
  );
  const generation = two.state.chat.view?.generation ?? 0;

  expect(two.effects).toEqual(
    expect.arrayContaining([
      { kind: "load-work", chat: CHAT, turn: entryId(1), generation },
      { kind: "watch-work", chat: CHAT, turn: entryId(3), generation },
    ]),
  );

  const work: Extract<Msg, { readonly kind: "work-event" }> = {
    kind: "work-event",
    chat: CHAT,
    generation,
    turn: entryId(3),
    event: {
      steps: [
        step("call:c", 4, { kind: "tool", name: "shell" }),
        step("call:e", 4, { kind: "tool", name: "edit" }),
      ],
    },
  };
  const read = play(two.state, work);

  expect(read.state.chat.view?.work.get(entryId(3))?.steps).toHaveLength(2);
  expect(read.effects).toEqual([{ kind: "read-calls", chat: CHAT, entries: [entryId(4)] }]);
  expect(play(read.state, work).effects).toEqual([]);
  expect(play(two.state, { ...work, generation: generation - 1 }).state).toBe(two.state);

  const expanded = play(read.state, { kind: "toggle-tools" });

  expect(expanded.state.expanded).toBe(true);
  expect(expanded.effects).toEqual([]);
  expect(deriveScreen(expanded.state).hints).toContainEqual({
    keycap: "ctrl+o",
    label: "collapse",
  });
});

test("ctrl+o reads the whole output of clipped tool calls once, and the card draws it", () => {
  const opened = play(running(), { kind: "toggle-tools" }).state;
  const generation = opened.chat.view?.generation ?? 0;
  const clipped = step("call:c", 4, {
    kind: "tool",
    name: "shell",
    label: "ran ls",
    text: "a\nb",
    clipped: 400,
    result: entryId(5),
    outcome: "ok",
  });
  const work: Extract<Msg, { readonly kind: "work-event" }> = {
    kind: "work-event",
    chat: CHAT,
    generation,
    turn: entryId(1),
    event: { steps: [clipped] },
  };
  const read = play(opened, work);

  expect(read.effects).toContainEqual({ kind: "read-whole", chat: CHAT, entries: [entryId(5)] });
  expect(play(read.state, work).effects).not.toContainEqual(
    expect.objectContaining({ kind: "read-whole" }),
  );

  const whole = play(read.state, {
    kind: "whole-read",
    chat: CHAT,
    texts: [{ entry: entryId(5), text: "a\nb\nc\nd" }],
  });
  const card = deriveScreen(whole.state)
    .transcript.turns.flatMap((shown) => shown.blocks)
    .find((block) => block.kind === "tool");

  expect(card?.kind === "tool" && card.card.body).toMatchObject({ text: "a\nb\nc\nd" });

  const collapsed = play(running(), work);

  expect(collapsed.effects).not.toContainEqual(expect.objectContaining({ kind: "read-whole" }));
});

test("with the work open, a new latest turn moves the watch and reads the last of the one before", () => {
  const opened = play(running(), { kind: "toggle-tools" }).state;
  const generation = opened.chat.view?.generation ?? 0;
  const steered = play(
    opened,
    chatEvent(
      change({ head: 2, runs: [run("running")], turns: [turn(1, "go"), turn(2, "and lint")] }),
    ),
  );

  expect(steered.effects).toEqual([
    { kind: "load-work", chat: CHAT, turn: entryId(1), generation },
    { kind: "watch-work", chat: CHAT, turn: entryId(2), generation },
  ]);

  const again = play(
    steered.state,
    chatEvent(change({ head: 2, runs: [run("running")], turns: [turn(2, "and lint")] })),
  );

  expect(again.effects).toEqual([
    { kind: "watch-work", chat: CHAT, turn: entryId(2), generation: generation + 1 },
  ]);
});

test("ctrl+home reads the turns before the oldest held, and a page for an older view is dropped", () => {
  const paged = play(
    fresh({ created: true }),
    chatEvent(
      change({
        head: 5,
        runs: [run("completed")],
        turns: [turn(5, "latest")],
        earlier: entryId(5),
      }),
    ),
  ).state;
  const generation = paged.chat.view?.generation ?? 0;

  expect(play(paged, { kind: "read-earlier" }).effects).toEqual([
    { kind: "load-turns", chat: CHAT, before: entryId(5), generation },
  ]);
  expect(play(idle(), { kind: "read-earlier" }).effects).toEqual([]);

  const page: Extract<Msg, { readonly kind: "turns-loaded" }> = {
    kind: "turns-loaded",
    chat: CHAT,
    generation,
    before: entryId(5),
    page: { turns: [turn(1, "first")], runs: [] },
  };

  expect(play(paged, page).state.chat.view?.turns.map((held) => held.text)).toEqual([
    "first",
    "latest",
  ]);
  expect(play(paged, { ...page, generation: generation + 1 }).state).toBe(paged);
});

test("a run that ends while the terminal is unfocused notifies and reads as done until a key is pressed", () => {
  const away = play(running(), { kind: "focus", focused: false }).state;
  const ended = play(
    away,
    chatEvent(
      change({
        head: 2,
        turns: [answered(1, "go", { entry: 2, text: "done" })],
        runs: [run("completed")],
      }),
    ),
  );

  expect(ended.effects).toEqual([{ kind: "notify", title: "Fix the build", body: "Finished" }]);
  expect(deriveScreen(ended.state).program).toEqual({
    state: "done",
    title: "Fix the build",
    msg: "Finished",
  });
  expect(deriveScreen(play(ended.state, { kind: "seen" }).state).program.state).toBe("idle");
});

test("a question that comes while the terminal is unfocused notifies once and reads as blocked", () => {
  const away = play(running(), { kind: "focus", focused: false }).state;
  const asked = play(away, asks("question_1", "Ship it?"));

  expect(asked.effects).toEqual([{ kind: "notify", title: "Fix the build", body: "Ship it?" }]);
  expect(deriveScreen(asked.state).program).toEqual({
    state: "blocked",
    kind: "question",
    title: "Fix the build",
    msg: "Ship it?",
  });
  expect(play(asked.state, asks("question_1", "Ship it?")).effects).toEqual([]);
  expect(play(running(), asks("question_1", "Ship it?")).effects).toEqual([]);
});

test("the status the terminal is told follows the run, and resume names the chat only once the server has it", () => {
  expect(deriveScreen(fresh()).program).toEqual({ state: "idle", title: null, msg: "Ready" });
  expect(deriveScreen(fresh()).resume).toBeNull();
  expect(deriveScreen(running()).program).toMatchObject({ state: "working" });
  expect(deriveScreen(running()).resume).toBe(CHAT);

  const failed = play(
    running(),
    chatEvent(
      change({ head: 1, turns: [turn(1, "go")], runs: [run("failed", { error: "No model." })] }),
    ),
  ).state;

  expect(deriveScreen(failed).program).toMatchObject({ state: "error", msg: "No model." });
});

test("an account change reads the catalog again, since the glance no longer carries accounts", () => {
  const MODELS_WITH_ACCOUNT: ModelsView = {
    ...MODELS,
    providers: MODELS.providers.map((provider) => ({
      ...provider,
      accounts: [{ id: "work", label: "Work", method: "api_key" }],
    })),
  };
  const provider = play(
    fresh(),
    { kind: "open", dialog: "accounts" },
    { kind: "models-listed", catalog: MODELS_WITH_ACCOUNT },
    { kind: "accept" },
    { kind: "move", by: 1 },
  ).state;

  expect(play(provider, { kind: "accept" }).effects).toEqual([
    {
      kind: "call",
      method: "accounts.select",
      params: { provider: "acme", account: "work" },
      done: "Switched account.",
      next: { kind: "list-models" },
    },
  ]);
});

test("an open connection says nothing, unless the server runs another version of the API", () => {
  const server = { version: "dev", build: "abc", schema: "0", id: "server_1", name: "studio" };
  const connection = (sameSchema: boolean) =>
    deriveScreen(
      play(idle(), { kind: "connection", state: { kind: "open", server, sameSchema } }).state,
    ).connection;

  expect(connection(true)).toBeNull();
  expect(connection(false)).toEqual({
    text: "studio runs another version: nyte server restart",
    tone: "warning",
  });
});

const tailnet = {
  kind: "remote",
  status: {
    enabled: true,
    state: "running",
    hostname: "studio",
    address: "https://studio.ts.net",
    https: "available",
  },
} as const;

const asking = (device: string, name: string, code: string): Msg => ({
  kind: "pairing",
  pairing: {
    window: { until: "2026-12-07T20:00:00Z", requests: [{ device, name, code }] },
    devices: [],
  },
});

test("pairing shows a code, asks about each device that asks, turns one away and pairs the next", () => {
  const remote = play(idle(), { kind: "open", dialog: "remote" }, tailnet);
  const listed = deriveScreen(remote.state).dialog;

  expect(listed?.kind === "list" ? listed.items[0]?.id : null).toBe("pair");

  const making = play(remote.state, { kind: "accept" });

  expect(making.effects).toContainEqual({ kind: "pair", open: true });
  expect(deriveScreen(making.state).dialog).toMatchObject({
    kind: "wait",
    status: "Making a pairing code…",
  });

  const shown = play(making.state, { kind: "pair-opened", qr: ["10", "01"] });
  const drawn = deriveScreen(shown.state);

  expect(drawn.dialog).toMatchObject({
    kind: "pair",
    qr: ["██████████", "██████████", "████▄▀████", "██████████", "██████████"],
  });
  expect(drawn.letters).toBe(true);

  const laptop = play(shown.state, asking("nodekey:1", "laptop", "418207"));

  expect(deriveScreen(laptop.state).dialog?.status).toBe(
    "laptop asks to pair, showing 418 207. Pair it only if your device shows the same.",
  );

  const turnedAway = play(laptop.state, { kind: "key", key: "n" });

  expect(calls(turnedAway.effects)).toEqual([["server.pairing.reject", { device: "nodekey:1" }]]);

  const paired = play(turnedAway.state, asking("nodekey:2", "iPhone", "000123"), {
    kind: "accept",
  });

  expect(paired.state.dialog).toBeNull();
  expect(calls(paired.effects)).toEqual([["server.pairing.confirm", { device: "nodekey:2" }]]);
  expect(paired.effects).toContainEqual({ kind: "pair", open: false });
});

test("esc withdraws a code still in use, and only closes one that expired", () => {
  const shown = play(
    idle(),
    { kind: "open", dialog: "remote" },
    tailnet,
    { kind: "accept" },
    { kind: "pair-opened", qr: ["1"] },
  ).state;

  expect(calls(play(shown, { kind: "close" }).effects)).toEqual([["server.pairing.close", {}]]);

  const expired = play(shown, { kind: "pairing", pairing: { devices: [] } }).state;

  expect(deriveScreen(expired).dialog).toMatchObject({
    kind: "wait",
    status: "The code expired, or another device was paired.",
  });
  expect(calls(play(expired, { kind: "close" }).effects)).toEqual([]);
});
