import { expect, test } from "bun:test";
import type { ModelsView } from "@nyte-ai/sdk/server";
import type { Effect } from "../../src/model/effect.ts";
import { deriveScreen } from "../../src/model/screen.ts";
import type { State } from "../../src/model/state.ts";
import {
  change,
  CHAT,
  chatEvent,
  entry,
  entryId,
  fresh,
  play,
  RUN,
  run,
  says,
  user,
} from "./fixture.ts";

const calls = (effects: readonly Effect[]) =>
  effects.flatMap((effect) => (effect.kind === "call" ? [[effect.method, effect.params]] : []));

const typing = (text: string) => ({ kind: "draft", text, cursor: text.length }) as const;

function idle(): State {
  return play(
    fresh({ created: true }),
    chatEvent(
      change(1, {
        snapshot: true,
        head: 2,
        runs: [run("completed")],
        entries: [entry(1, user("hi")), entry(2, says("hello"))],
      }),
    ),
  ).state;
}

function running(): State {
  return play(
    fresh({ created: true }),
    chatEvent(
      change(1, {
        snapshot: true,
        head: 1,
        runs: [run("running")],
        entries: [entry(1, user("go"))],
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
    seq: 1,
    chat: CHAT,
    create: { folder: "/work", model: { provider: "scripted", id: "scripted" }, thinking: "high" },
    text: "fix the build",
    delivery: "steer",
  });
  expect(state.draft).toBe("");
  expect(deriveScreen(state).sending).toEqual(["fix the build"]);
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
  const { state, effects } = play(sent, {
    kind: "settled",
    seq: 1,
    chat: CHAT,
    text: "hello",
    failure: "The server is away.",
  });

  expect(state.draft).toBe("hello");
  expect(state.notice).toEqual({ tone: "error", text: "The server is away." });
  expect(state.sending).toEqual([]);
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

test("Enter answers a question with the option picked, and typing steers instead", () => {
  const asked = play(
    running(),
    chatEvent(
      change(2, {
        head: 1,
        questions: [
          {
            id: "question_1",
            run: RUN,
            text: "Which?",
            options: [
              { id: "a", label: "A" },
              { id: "b", label: "B" },
            ],
          },
        ],
      }),
    ),
  ).state;

  expect(deriveScreen(asked).choosing).toBe(true);
  expect(
    calls(play(asked, { kind: "move", by: 1 }, { kind: "submit", delivery: "steer" }).effects),
  ).toEqual([["questions.answer", { chat: CHAT, question: "question_1", option: "b" }]]);

  const steered = play(asked, typing("neither"), { kind: "submit", delivery: "steer" }).effects;

  expect(calls(steered)).toEqual([]);
  expect(steered.find((effect) => effect.kind === "send")).toMatchObject({ text: "neither" });
});

test("a question without options is answered with what was typed", () => {
  const asked = play(
    running(),
    chatEvent(
      change(2, {
        head: 1,
        questions: [{ id: "question_1", run: RUN, text: "Name?", options: [] }],
      }),
    ),
  ).state;

  expect(calls(play(asked, typing("Ada"), { kind: "submit", delivery: "steer" }).effects)).toEqual([
    ["questions.answer", { chat: CHAT, question: "question_1", text: "Ada" }],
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

test("choosing an entry in the branch list continues the chat from it", () => {
  const { effects } = play(
    idle(),
    { kind: "open", dialog: "tree" },
    { kind: "typed", text: "you" },
    { kind: "accept" },
  );

  expect(calls(effects)).toEqual([["chats.move", { chat: CHAT, entry: entryId(1) }]]);
});

test("typing @ lists the folder's files once and Tab puts the path in the message", () => {
  const asked = play(idle(), typing("look at @rea"));

  expect(asked.effects).toEqual([{ kind: "list-files", folder: "/work" }]);

  const listed = play(
    asked.state,
    { kind: "files", folder: "/work", paths: ["src/main.ts", "README.md"] },
    typing("look at @rea"),
  );

  expect(listed.effects).toEqual([]);
  expect(deriveScreen(listed.state).mention?.paths).toEqual(["README.md"]);
  expect(play(listed.state, { kind: "accept" }).state.draft).toBe("look at @README.md ");
});

test("a run's changes are loaded between its two snapshots, undone and put back", () => {
  const changed = play(
    fresh({ created: true }),
    chatEvent(
      change(1, {
        snapshot: true,
        head: 2,
        entries: [entry(1, user("edit")), entry(2, says("done"))],
        runs: [
          run("completed", {
            changes: {
              files: [{ path: "/work/a.txt", added: 1, removed: 0 }],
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

  const undo = play(loaded.state, { kind: "key", key: "u" });

  expect(undo.effects).toEqual([
    {
      kind: "restore",
      run: RUN,
      folder: "/work",
      to: "tree-before",
      from: "tree-after",
      undo: false,
    },
  ]);

  const undone = play(undo.state, {
    kind: "restored",
    run: RUN,
    undo: false,
    result: { cursor: "9", before: "snap", restored: ["a.txt"], kept: ["b.txt"] },
  });

  expect(undone.state.notice).toEqual({
    tone: "warning",
    text: "Undid 1 file; left 1 alone because it has changed since.",
  });
  expect(play(undone.state, { kind: "key", key: "u" }).effects).toEqual([]);
  expect(play(undone.state, { kind: "key", key: "r" }).effects).toEqual([
    {
      kind: "restore",
      run: RUN,
      folder: "/work",
      to: "tree-after",
      from: "tree-before",
      undo: true,
    },
  ]);
});

test("a run with a change card that hasn't ended can't be reviewed yet", () => {
  const going = play(
    fresh({ created: true }),
    chatEvent(
      change(1, {
        snapshot: true,
        head: 1,
        entries: [entry(1, user("edit"))],
        runs: [run("running", { changes: { files: [] } })],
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
  expect(deriveScreen(opened).footer.left).toBe("work · main");
});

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

test("the model picker leaves hidden models out, and a pick applies to the chat not yet created", () => {
  const opened = play(
    fresh(),
    { kind: "models", view: MODELS },
    { kind: "open", dialog: "models" },
  ).state;
  const screen = deriveScreen(opened);

  expect(
    screen.dialog?.kind === "list" ? screen.dialog.items.map((item) => item.id) : null,
  ).toEqual(["acme/big"]);
  expect(calls(play(opened, { kind: "key", key: "^d" }).effects)).toEqual([
    ["models.set_default", { model: { provider: "acme", id: "big" } }],
  ]);
  expect(calls(play(opened, { kind: "key", key: "^s" }).effects)).toEqual([
    ["models.set_listing", { model: { provider: "acme", id: "big" }, starred: true }],
  ]);

  const picked = play(opened, { kind: "accept" }).state;

  expect(picked.model).toEqual({ provider: "acme", id: "big" });
  expect(deriveScreen(picked).footer.left).toContain("big");
});

test("a sign-in follows the provider's steps: paste is answered, done closes, Esc cancels", () => {
  const menu = play(
    fresh(),
    { kind: "models", view: MODELS },
    { kind: "open", dialog: "accounts" },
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

function row(id: string, updated: string, parent?: true) {
  return {
    chat: {
      id: `chat_${id}` as const,
      title: id,
      held: false,
      created_at: updated,
      updated_at: updated,
      ...(parent ? { parent: { chat: CHAT, run: RUN, call: "c" } } : {}),
    },
    waiting: 0,
    asking: 0,
  };
}

test("--resume opens the newest chat that isn't a delegated one, once the list arrives", () => {
  const { state, effects } = play(fresh({ resumeLatest: true }), {
    kind: "chats-event",
    event: {
      cursor: "1",
      snapshot: true,
      chats: [
        row("older", "2026-01-01"),
        row("child", "2026-03-01", true),
        row("newer", "2026-02-01"),
      ],
    },
  });

  expect(state.chat).toEqual({ id: "chat_newer", created: true, view: null });
  expect(effects).toEqual([{ kind: "follow", chat: "chat_newer" }]);
});

test("a run that ends while the terminal is unfocused notifies and reads as done until a key is pressed", () => {
  const away = play(running(), { kind: "focus", focused: false }).state;
  const ended = play(
    away,
    chatEvent(change(2, { head: 2, entries: [entry(2, says("done"))], runs: [run("completed")] })),
  );

  expect(ended.effects).toEqual([{ kind: "notify", title: "Fix the build", body: "Finished" }]);
  expect(deriveScreen(ended.state).program).toEqual({
    state: "done",
    title: "Fix the build",
    msg: "Finished",
  });
  expect(deriveScreen(play(ended.state, { kind: "seen" }).state).program.state).toBe("idle");
});

test("the status the terminal is told follows the run, and resume names the chat only once the server has it", () => {
  expect(deriveScreen(fresh()).program).toEqual({ state: "idle", title: null, msg: "Ready" });
  expect(deriveScreen(fresh()).resume).toBeNull();
  expect(deriveScreen(running()).program).toMatchObject({ state: "working" });
  expect(deriveScreen(running()).resume).toBe(CHAT);

  const failed = play(
    running(),
    chatEvent(change(2, { head: 1, runs: [run("failed", { error: "No model." })] })),
  ).state;

  expect(deriveScreen(failed).program).toMatchObject({ state: "error", msg: "No model." });
});
