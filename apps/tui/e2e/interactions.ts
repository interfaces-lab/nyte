import { execFileSync } from "node:child_process";
import { join } from "node:path";
import type { ChatsChange, IdChat } from "@nyte-ai/sdk/server";
import { dial } from "@nyte-ai/sdk/server/node";
import { hasLine } from "./qa.ts";
import type { Interaction, Qa } from "./qa.ts";
import { FAKE_QUESTION, FAKE_TRANSCRIPT, seed } from "./stack.ts";

const SKILL = "---\nname: review\ndescription: Review a branch\n---\nRead the diff.\n";

async function read(qa: Qa, chat: IdChat = qa.chat): Promise<ChatsChange> {
  return qa.stack.server.call("chats.read", { chat });
}

async function lastRun(qa: Qa): Promise<string | undefined> {
  const chat = await read(qa).catch(() => undefined);

  return chat?.runs?.at(-1)?.status;
}

function shows(qa: Qa, line: string): boolean {
  return hasLine(qa.tui.frame(), line);
}

function quits(qa: Qa): () => boolean {
  let code: number | undefined;

  void qa.tui.app.runner.exited.then((exited) => {
    code = exited;
  });

  return () => code === 0;
}

async function scrollTo(qa: Qa, line: string): Promise<void> {
  for (let page = 0; page < 10 && !shows(qa, line); page += 1) await qa.press("pageup");

  await qa.seesLine(line);
}

async function clear(qa: Qa, length: number): Promise<void> {
  for (let left = length; left > 0; left -= 1) await qa.press("backspace");
}

/** Everything a person does with the TUI, each played by `bun test` and shown by `qa:show`. */
export const INTERACTIONS: readonly Interaction[] = [
  {
    name: "A chat with thinking, a shell call, an edit and a failed run is drawn whole",
    seed: FAKE_TRANSCRIPT,
    async play(qa) {
      await qa.seesLine("✗ The scripted model gave up on purpose.");
      await qa.seesLine("I wrote NOTES.md with two points, and pnpm build still passes.");
      await qa.seesLine("✓ edited NOTES.md  +4 -0");
      await scrollTo(qa, "◆ Thought");
      await qa.seesLine("✓ ran ls -a  4 lines");
      await qa.seesLine("The folder holds a README and nothing else yet.");
      await qa.expect("the terminal is titled after the chat", () =>
        qa.tui.terminal.titles.includes(
          "Nyte - A chat with thinking, a shell call, an edit and a failed run is drawn whole",
        ),
      );
    },
  },
  {
    name: "Enter sends a message and the answer streams in",
    async play(qa) {
      await qa.sees("Ask anything");
      await qa.type("say hello from qa");
      await qa.press("enter");
      await qa.seesLine("hello from qa");
    },
  },
  {
    name: "Tab queues a message behind a run that waits for an answer",
    seed: [FAKE_QUESTION],
    async play(qa) {
      await qa.sees("Ship it today?");
      await qa.type("and then deploy");
      await qa.press("tab");
      await qa.sees("queued · ctrl+q pending");
      await qa.expect("the server holds the message in the inbox", async () =>
        ((await read(qa)).inbox ?? []).some((item) => item.text === "and then deploy"),
      );
    },
  },
  {
    name: "Esc stops the run that is going",
    async play(qa) {
      await qa.type("sleep 30");
      await qa.press("enter");
      await qa.sees("Working ·");
      await qa.sees("esc stop");
      await qa.press("escape");
      await qa.expect("the run is stopped", async () => (await lastRun(qa)) === "stopped");
    },
  },
  {
    name: "Stop the run, from the palette",
    async play(qa) {
      await qa.type("sleep 30");
      await qa.press("enter");
      await qa.expect("the run is running", async () => (await lastRun(qa)) === "running");
      await qa.command("Stop the run");
      await qa.expect("the run is stopped", async () => (await lastRun(qa)) === "stopped");
    },
  },
  {
    name: "Ctrl+C clears the draft before it quits",
    async play(qa) {
      await qa.type("a draft to throw away");
      await qa.sees("a draft to throw away");
      await qa.press("ctrl+c");
      await qa.lacks("a draft to throw away");
      const quit = quits(qa);
      await qa.press("ctrl+c");
      await qa.expect("the app quits with 0", quit);
    },
  },
  {
    name: "Enter answers a question with the option picked",
    seed: [FAKE_QUESTION],
    async play(qa) {
      await qa.sees("Ship it today?");
      await qa.press("down");
      await qa.press("enter");
      await qa.seesLine("You answered: No");
    },
  },
  {
    name: "A question without options is answered with what was typed",
    seed: [{ lines: ["ask What should the branch be called?"] }],
    async play(qa) {
      await qa.sees("What should the branch be called?");
      await qa.type("fix-login");
      await qa.press("enter");
      await qa.seesLine("You answered: fix-login");
    },
  },
  {
    name: "A secret is typed masked in its own prompt and reaches activity.act",
    seed: [{ lines: ["say I need a token to open the pull request."] }],
    async play(qa) {
      const value = "ghp_s3cret";
      const acts: string[] = [];
      const holding = new AbortController();
      const engine = dial(join(qa.stack.home, "server", "engine.sock"));

      void (async () => {
        for await (const act of engine.watch(
          "activity.notify",
          {
            id: `secret_${crypto.randomUUID()}`,
            app: "secrets",
            state: "blocked",
            kind: "secret",
            title: "GitHub token",
            msg: "To open the pull request.\nhttps://github.com/settings/tokens",
            chat: qa.chat,
          },
          { signal: holding.signal },
        )) {
          if (act.text !== undefined) acts.push(act.text);
        }
      })().catch(() => undefined);

      try {
        await qa.sees("GitHub token");
        await qa.sees("To open the pull request.");
        await qa.sees("https://github.com/settings/tokens");
        await qa.sees("esc later");
        await qa.press("escape");
        await qa.lacks("GitHub token");
        await qa.command("Answer the question");
        await qa.sees("GitHub token");
        await qa.type(value);
        await qa.sees("•".repeat(value.length));
        await qa.expect("the value is nowhere on screen", () => !qa.tui.frame().includes(value));
        await qa.press("enter");
        await qa.expect("activity.act carries the value as text", () => acts.includes(value));
        await qa.lacks("GitHub token");
        await qa.expect(
          "the composer never held the value",
          () => !qa.tui.app.store.state().draft.includes(value) && !qa.tui.frame().includes(value),
        );
      } finally {
        holding.abort();
        engine.close();
      }
    },
  },
  {
    name: "Esc puts a question off, and the palette brings it back",
    seed: [FAKE_QUESTION],
    async play(qa) {
      await qa.sees("esc later");
      await qa.press("escape");
      await qa.lacks("esc later");
      await qa.command("Answer the question");
      await qa.sees("esc later");
      await qa.sees("Ship it today?");
    },
  },
  {
    name: "@ offers the folder's files, and tab puts the path in",
    files: { "docs/guide.md": "# Guide\n" },
    async play(qa) {
      await qa.type("look at @gui");
      await qa.sees("docs/guide.md");
      await qa.press("tab");
      await qa.sees("look at @docs/guide.md");
    },
  },
  {
    name: "/ offers the folder's skills, and the sent turn reads as typed",
    files: { ".nyte/skills/review/SKILL.md": SKILL },
    async play(qa) {
      await qa.type("/rev");
      await qa.sees("Review a branch");
      await qa.press("tab");
      await qa.sees("/review ");
      await qa.type("the parser");
      await qa.press("enter");
      await qa.sees("You said: /review the parser");
      await qa.expect("the server keeps the skill as a link to its file", async () => {
        const turns = (await read(qa)).turns ?? [];

        return (
          turns.at(-1)?.text ===
          `[$review](${join(qa.folder, ".nyte/skills/review/SKILL.md")}) the parser`
        );
      });
    },
  },
  {
    name: "Ctrl+K lists the commands, each with its key beside it",
    async play(qa) {
      await qa.sees("Ask anything");
      await qa.press("ctrl+k");
      await qa.sees("Commands");
      await qa.sees("Switch chat");
      await qa.sees("ctrl+r");
    },
  },
  {
    name: "Ctrl+R switches to another chat",
    seed: [{ lines: ["say this is the first chat"] }],
    async play(qa) {
      await seed({ ...qa.stack, folder: qa.folder }, "The other chat", [
        { lines: ["say this is the other chat"] },
      ]);
      await qa.seesLine("this is the first chat");
      await qa.press("ctrl+r");
      await qa.sees("Chats");
      await qa.type("The other");
      await qa.press("enter");
      await qa.seesLine("this is the other chat");
    },
  },
  {
    name: "/new starts a new chat",
    seed: [{ lines: ["say an old conversation"] }],
    async play(qa) {
      await qa.seesLine("an old conversation");
      await qa.type("/new");
      await qa.sees("Start a new chat");
      await qa.press("enter");
      await qa.lacks("an old conversation");
      await qa.sees("Ask anything");
    },
  },
  {
    name: "Rename this chat",
    seed: [{ lines: ["say hi"] }],
    async play(qa) {
      await qa.command("Rename this chat");
      await qa.sees("Rename this chat");
      await clear(qa, "Rename this chat".length);
      await qa.type("Fixing the login");
      await qa.press("enter");
      await qa.expect(
        "the server has the new title",
        async () => (await read(qa)).chat?.title === "Fixing the login",
      );
    },
  },
  {
    name: "Edit a message sends it again as a new branch",
    seed: [{ lines: ["say one"] }],
    async play(qa) {
      await qa.seesLine("one");
      await qa.command("Edit a message");
      await qa.sees("Edit a message");
      await qa.press("enter");
      await clear(qa, "one".length);
      await qa.type("two");
      await qa.press("enter");
      await qa.seesLine("two");
    },
  },
  {
    name: "Compact the chat, from the palette",
    seed: [{ lines: ["say something worth keeping"] }],
    async play(qa) {
      await qa.command("Compact the chat");
      await qa.sees("Compacted the chat.");
    },
  },
  {
    name: "Ctrl+O shows a tool's whole output",
    seed: [{ lines: ["run seq 1 30"] }],
    async play(qa) {
      await qa.seesLine("… 27 earlier lines · ctrl+o expand");
      await qa.press("ctrl+o");
      await qa.seesLine("15");
      await qa.lacks("27 earlier lines");
    },
  },
  {
    name: "Git: stage a file and commit it",
    files: { "notes.txt": "a note\n" },
    async play(qa) {
      await qa.command("Git: status, stage, commit, push");
      await qa.sees("notes.txt");
      await qa.press("space");
      await qa.expect("git has notes.txt staged", async () => {
        const status = await qa.stack.server.call("git.status", { folder: qa.folder });

        return (status.files ?? []).some(
          (file) => file.path === "notes.txt" && file.index === "added",
        );
      });
      await qa.press("c");
      await qa.sees("Commit what is staged");
      await qa.type("Add a note");
      await qa.press("enter");
      await qa.expect("the commit is on main", async () => {
        const log = await qa.stack.server.call("git.log", { folder: qa.folder, limit: 1 });

        return log.commits[0]?.subject === "Add a note";
      });
    },
  },
  {
    name: "Search the folder's files",
    files: { "docs/guide.md": "# Guide\nfind me here\n" },
    async play(qa) {
      await qa.command("Search the folder's files");
      await qa.sees("Search the folder's files");
      await qa.type("find me");
      await qa.press("enter");
      await qa.sees("guide.md");
    },
  },
  {
    name: "Review what the run changed",
    seed: [{ lines: ["edit NOTES.md | | a new note"] }],
    async play(qa) {
      await qa.command("Review what the run changed");
      await qa.sees("What the run changed");
      await qa.sees("NOTES.md");
      await qa.press("enter");
      await qa.sees("+ a new note");
    },
  },
  {
    name: "Choose the model for new chats",
    async play(qa) {
      await qa.command("Choose the model for new chats");
      await qa.sees("Model for new chats");
      await qa.sees("Scripted");
    },
  },
  {
    name: "Choose how hard the model thinks",
    async play(qa) {
      await qa.command("Choose how hard the model thinks");
      await qa.sees("How hard the model thinks");
    },
  },
  {
    name: "Sign in to a provider, or switch account",
    async play(qa) {
      await qa.command("Sign in to a provider, or switch account");
      await qa.sees("Providers and accounts");
    },
  },
  {
    name: "Keys lists what each key does",
    async play(qa) {
      await qa.command("Keys");
      await qa.sees("read the earlier turns");
      await qa.sees("write the message in your editor");
    },
  },
  {
    name: "Copy the last reply",
    seed: [{ lines: ["say copy me please"] }],
    async play(qa) {
      await qa.seesLine("copy me please");
      await qa.command("Copy the last reply");
      await qa.expect("the reply is on the clipboard", () =>
        qa.tui.terminal.copied.includes("copy me please"),
      );
    },
  },
  {
    name: "Ctrl+Q opens the waiting messages, and x takes one out",
    seed: [FAKE_QUESTION],
    async play(qa) {
      await qa.sees("Ship it today?");
      await qa.type("and then deploy");
      await qa.press("tab");
      await qa.sees("queued · ctrl+q pending");
      await qa.press("ctrl+q");
      await qa.sees("Waiting messages");
      await qa.press("x");
      await qa.expect(
        "the inbox is empty",
        async () => ((await read(qa)).inbox ?? []).length === 0,
      );
    },
  },
  {
    name: "Enter while a run is going steers the message into it",
    async play(qa) {
      await qa.type("sleep 2");
      await qa.press("enter");
      await qa.expect("the run is running", async () => (await lastRun(qa)) === "running");
      await qa.type("say steered in");
      await qa.press("enter");
      await qa.seesLine("steered in");
      await qa.expect("one run answered both", async () => {
        const runs = (await read(qa)).runs;

        return runs?.length === 1 && runs[0]?.status === "completed";
      });
    },
  },
  {
    name: "Messages held by a stop are delivered from the palette",
    async play(qa) {
      await qa.type("sleep 30");
      await qa.press("enter");
      await qa.expect("the run is running", async () => (await lastRun(qa)) === "running");
      await qa.type("say delivered afterwards");
      await qa.press("tab");
      await qa.press("escape");
      await qa.expect("the stopped chat holds its inbox", async () => (await read(qa)).chat.held);
      await qa.command("Deliver the waiting messages");
      await qa.seesLine("delivered afterwards");
    },
  },
  {
    name: "Switch branch goes back to a reply before an edit",
    seed: [{ lines: ["say one"] }],
    async play(qa) {
      await qa.seesLine("one");
      await qa.command("Edit a message");
      await qa.press("enter");
      await clear(qa, "one".length);
      await qa.type("two");
      await qa.press("enter");
      await qa.seesLine("two");
      await qa.expect("the edit's run has ended", async () => (await lastRun(qa)) === "completed");
      await qa.command("Switch branch");
      await qa.sees("Branches");
      await qa.type("assistant: one");
      await qa.press("enter");
      await qa.expect(
        "the transcript ends at say one, with two gone",
        () => shows(qa, "› say one") && !shows(qa, "two") && !shows(qa, "› say two"),
      );
    },
  },
  {
    name: "Esc twice opens the branches, and picking your message rewrites it as a new version",
    seed: [{ lines: ["say alpha"] }, { lines: ["say beta"] }],
    async play(qa) {
      await qa.seesLine("beta");
      await qa.press("escape");
      await qa.sees("Esc again to go back to an earlier message");
      await qa.press("escape");
      await qa.sees("• user: say alpha");
      await qa.type("user: say alpha");
      await qa.press("enter");
      await qa.sees("✎ say alpha");
      await qa.expect("the transcript rolled back to before the message", () => !shows(qa, "beta"));
      await clear(qa, "say alpha".length);
      await qa.type("say gamma");
      await qa.press("enter");
      await qa.seesLine("gamma");
      await qa.lacks("beta");
      await qa.seesLine("› say gamma");
    },
  },
  {
    name: "Ctrl+U lists only your messages among the branches, and ← folds one",
    seed: [{ lines: ["say one"] }, { lines: ["say two"] }],
    async play(qa) {
      await qa.seesLine("two");
      await qa.command("Switch branch");
      await qa.sees("assistant: one");
      await qa.press("ctrl+u");
      await qa.sees("Branches [user]");
      await qa.lacks("assistant: one");
      await qa.press("ctrl+u");
      await qa.sees("assistant: one");
      await qa.type("user: say one");
      await qa.press("left");
      await qa.sees("⊞ • user: say one");
      await qa.press("right");
      await qa.lacks("⊞");
    },
  },
  {
    name: "Fork from a message starts a new chat from before it, with the message to send",
    seed: [{ lines: ["say alpha"] }, { lines: ["say beta"] }],
    async play(qa) {
      await qa.seesLine("beta");
      await qa.command("Fork from a message");
      await qa.sees("Fork from a message");
      await qa.type("say beta");
      await qa.press("enter");
      await qa.sees("❯ say beta");
      await qa.expect("the transcript stops before beta", () => !shows(qa, "beta"));
      await qa.expect(
        "the screen is on another chat",
        () => qa.tui.app.store.state().chat.id !== qa.chat,
      );
      await qa.seesLine("alpha");
      await clear(qa, "beta".length);
      await qa.type("delta");
      await qa.press("enter");
      await qa.seesLine("delta");
      await qa.expect("the chat it came from still ends at beta", async () => {
        const turns = (await read(qa)).turns ?? [];

        return turns.at(-1)?.text === "say beta";
      });
    },
  },
  {
    name: "Fork from the first message starts an empty chat with it to send",
    seed: [{ lines: ["say alpha"] }],
    async play(qa) {
      await qa.seesLine("alpha");
      await qa.type("/fork");
      await qa.sees("Start a new chat from a message you sent");
      await qa.press("enter");
      await qa.sees("Fork from a message");
      await qa.press("enter");
      await qa.sees("❯ say alpha");
      await qa.expect("the screen is on a new chat", () => {
        const chat = qa.tui.app.store.state().chat;

        return chat.id !== qa.chat && !chat.created;
      });
      await qa.press("enter");
      await qa.seesLine("alpha");
      await qa.expect(
        "the new chat was made with that message",
        () => qa.tui.app.store.state().chat.created,
      );
    },
  },
  {
    name: "/clone copies the chat into a new one",
    seed: [{ lines: ["say alpha"] }],
    async play(qa) {
      await qa.seesLine("alpha");
      await qa.type("/clone");
      await qa.sees("Copy this chat into a new one");
      await qa.press("enter");
      await qa.expect(
        "the screen is on another chat",
        () => qa.tui.app.store.state().chat.id !== qa.chat,
      );
      await qa.seesLine("alpha");
      await qa.type("say omega");
      await qa.press("enter");
      await qa.seesLine("omega");
      await qa.expect(
        "the chat it came from has one turn",
        async () => (await read(qa)).turns?.length === 1,
      );
    },
  },
  {
    name: "Editing waits until the message being written is sent or cleared",
    seed: [{ lines: ["say alpha"] }],
    async play(qa) {
      await qa.seesLine("alpha");
      await qa.type("half a thought");
      await qa.command("Edit a message");
      await qa.press("enter");
      await qa.sees("Send or clear the message you're writing first");
      await qa.sees("❯ half a thought");
    },
  },
  {
    name: "Ctrl+Home reads the turns before the first ones loaded",
    seed: Array.from({ length: 22 }, (_, turn) => ({
      lines: [`say turn ${String(turn + 1).padStart(2, "0")}`],
    })),
    async play(qa) {
      await qa.seesLine("turn 22");
      await qa.expect(
        "the oldest turns aren't loaded",
        () => qa.tui.app.store.state().chat.view?.earlier !== null,
      );
      await qa.press("ctrl+home");
      await qa.expect(
        "every turn is loaded",
        () => qa.tui.app.store.state().chat.view?.earlier === null,
      );

      await scrollTo(qa, "turn 01");
    },
  },
  {
    name: "Page Up scrolls back, and Ctrl+End returns to the latest",
    seed: [{ lines: ["run seq 1 120"] }],
    async play(qa) {
      await qa.press("ctrl+o");
      await qa.expect("the last line is on screen", () => shows(qa, "120"));
      await qa.press("pageup");
      await qa.expect("the last line scrolled away", () => !shows(qa, "120"));
      await qa.press("ctrl+end");
      await qa.expect("the last line is back", () => shows(qa, "120"));
    },
  },
  {
    name: "Ctrl+G writes the message in the editor",
    edited: "say written in the editor",
    async play(qa) {
      await qa.press("ctrl+g");
      await qa.sees("say written in the editor");
      await qa.press("enter");
      await qa.seesLine("written in the editor");
    },
  },
  {
    name: "Git: show a file's diff",
    files: { "notes.txt": "a note about the diff\n" },
    async play(qa) {
      await qa.command("Git: status, stage, commit, push");
      await qa.sees("notes.txt");
      await qa.press("d");
      await qa.sees("+ a note about the diff");
    },
  },
  {
    name: "Git: create a branch and switch back to main",
    async play(qa) {
      const head = async (): Promise<string | undefined> =>
        (await qa.stack.server.call("git.refs", { folder: qa.folder })).branch;

      await qa.command("Git: status, stage, commit, push");
      await qa.press("b");
      await qa.sees("Create a branch and switch to it");
      await qa.type("fix-login");
      await qa.press("enter");
      await qa.expect("HEAD is on fix-login", async () => (await head()) === "fix-login");
      await qa.sees("fix-login · no upstream");
      await qa.press("o");
      await qa.sees("Switch to a branch");
      await qa.type("main");
      await qa.sees("❯ main");
      await qa.press("enter");
      await qa.expect("HEAD is on main", async () => (await head()) === "main");
    },
  },
  {
    name: "Git: push the branch to its remote",
    remote: true,
    async play(qa) {
      await qa.command("Git: status, stage, commit, push");
      await qa.press("p");
      await qa.expect("the remote has main", () => {
        try {
          execFileSync("git", ["--git-dir", `${qa.folder}.git`, "rev-parse", "--verify", "main"], {
            stdio: "ignore",
          });

          return true;
        } catch {
          return false;
        }
      });
    },
  },
  {
    name: "Ctrl+S stars a model in the picker",
    async play(qa) {
      await qa.command("Choose the model for new chats");
      await qa.sees("Scripted");
      await qa.press("ctrl+s");
      await qa.expect("the server has the model starred", async () => {
        const listed = await qa.stack.server.call("models.list", {});

        return (listed.listings ?? []).some(
          (listing) => listing.model.id === "scripted" && listing.starred === true,
        );
      });
    },
  },
  {
    name: "Remote access opens its dialog",
    async play(qa) {
      await qa.command("Remote access over Tailscale");
      await qa.sees("Remote access");
    },
  },
  {
    name: "Slash commands open what the palette opens",
    async play(qa) {
      await qa.type("/resume");
      await qa.sees("Resume a chat");
      await qa.press("enter");
      await qa.sees("Chats");
      await qa.press("escape");
      await qa.lacks("type to filter");
      await qa.type("/login");
      await qa.sees("Sign in to a provider");
      await qa.press("enter");
      await qa.sees("Providers and accounts");
      await qa.press("escape");
      await qa.lacks("Providers and accounts");
      await qa.type("/help");
      await qa.sees("Show the keys");
      await qa.press("enter");
      await qa.sees("read the earlier turns");
    },
  },
  {
    name: "Quit, from the palette",
    async play(qa) {
      const quit = quits(qa);
      await qa.command("Quit");
      await qa.expect("the app quits with 0", quit);
    },
  },
];
