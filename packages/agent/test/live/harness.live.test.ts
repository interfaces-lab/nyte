import { execFileSync } from "node:child_process";
import { randomBytes, randomUUIDv7 } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type {
  ActivityRecord,
  IdChat,
  ModelsProvider,
  ReviewFile,
  StoreThinking,
} from "@nyte-ai/sdk/server";
import { harnessEngine } from "../../src/harness/engine.ts";
import { toolResults } from "../agents.ts";
import { sendTo, settle, transcript } from "../chats.ts";
import { SERVER_START_MS, startRig } from "../rig.ts";
import type { Rig } from "../rig.ts";

const live = process.env["NYTE_LIVE"] === "1";
const TURN_MS = 5 * 60 * 1000;

interface Cheap {
  readonly provider: string;
  pick(provider: ModelsProvider): string | undefined;
  readonly thinking: StoreThinking;
  readonly why: string;
}

const CLAUDE: Cheap = {
  provider: "claude-code",
  pick: (provider) =>
    provider.models.find((model) => model.id === "haiku")?.id ??
    provider.models.find((model) => model.id.includes("haiku"))?.id,
  thinking: "low",
  why: "Haiku, the smallest and cheapest Claude model, at low effort.",
};

const CODEX: Cheap = {
  provider: "codex-cli",
  pick: (provider) =>
    provider.models.find((model) => model.id === "gpt-6-luna")?.id ??
    provider.models.find((model) => /luna|mini/u.test(model.id))?.id,
  thinking: "low",
  why: "GPT-6 Luna, which Codex calls its fast and affordable model, at low effort.",
};

function watchBlocked(active: Rig) {
  const records: ActivityRecord[] = [];
  const watching = new AbortController();
  const seen = new Set<string>();
  let waiting: ((record: ActivityRecord) => void)[] = [];

  void (async () => {
    try {
      for await (const { records: listed } of active.server.watch(
        "activity.watch",
        {},
        { signal: AbortSignal.any([watching.signal, active.signal]) },
      )) {
        for (const record of listed) {
          if (record.state !== "blocked" || seen.has(record.id)) continue;
          seen.add(record.id);
          records.push(record);
          for (const wake of waiting) wake(record);
          waiting = [];
        }
      }
    } catch {}
  })();

  return {
    records,
    next: () => new Promise<ActivityRecord>((resolve) => waiting.push(resolve)),
    stop: () => watching.abort(),
  };
}

describe.runIf(live)("the harness engine against the agents installed here", () => {
  let rig: Rig;
  let blocked: ReturnType<typeof watchBlocked>;
  let providers: ModelsProvider[];

  beforeAll(async () => {
    rig = await startRig((link) => [harnessEngine({ link, idleMs: 4000 })]);
    blocked = watchBlocked(rig);
    providers = await rig.published((published) =>
      [CLAUDE, CODEX].every((cheap) =>
        published.some((provider) => provider.id === cheap.provider),
      ),
    );
  }, SERVER_START_MS + TURN_MS);

  afterAll(async () => {
    blocked.stop();
    await rig?.stop();
  });

  const tempFolder = () => realpathSync(mkdtempSync("/tmp/nyte-live-"));

  const chatWith = async (cheap: Cheap, folder = tempFolder()) => {
    const provider = providers.find((listed) => listed.id === cheap.provider);
    const model = provider === undefined ? undefined : cheap.pick(provider);

    expect(model, `${cheap.provider} lists a cheap model`).toBeDefined();
    const { chat, events } = await rig.newChat({
      model: { provider: cheap.provider, id: model ?? "" },
      thinking: cheap.thinking,
      folder,
    });

    return { chat, events, folder };
  };

  const runsAShellCommand = async (cheap: Cheap): Promise<void> => {
    const token = `nyte-live-${randomBytes(4).toString("hex")}`;
    const { chat, events } = await chatWith(cheap);
    const { landed, run } = await rig.ask(
      chat,
      events,
      `Run the shell command "echo ${token}" with your shell tool and reply with exactly what it printed.`,
    );

    console.log(`${cheap.provider} (${cheap.why}):\n${landed.join("\n")}`);
    expect(run.status, run.error).toBe("completed");
    expect(
      landed.some(
        (line) => line.startsWith("assistant:") && line.includes(token) && line.includes("{"),
      ),
    ).toBe(true);
    expect(landed.some((line) => line.startsWith("tool ok:") && line.includes(token))).toBe(true);
    expect(landed.at(-1)).toContain(token);
    expect(blocked.records).toEqual([]);
  };

  const writesAFile = async (cheap: Cheap): Promise<void> => {
    const token = `nyte-live-${randomBytes(4).toString("hex")}`;
    const { chat, events, folder } = await chatWith(cheap);
    const { landed, run } = await rig.ask(
      chat,
      events,
      `Create the file nyte-live.txt in the current folder containing exactly "${token}", using your own file editing tool rather than the shell. Then reply with the word done.`,
    );

    console.log(`${cheap.provider} (${cheap.why}):\n${landed.join("\n")}`);
    expect(run.status, run.error).toBe("completed");
    expect(readFileSync(join(folder, "nyte-live.txt"), "utf8")).toContain(token);
    expect(landed.some((line) => line.startsWith("tool ok:"))).toBe(true);
    expect(blocked.records).toEqual([]);
  };

  test("Claude Code runs a shell command in full access", () => runsAShellCommand(CLAUDE), TURN_MS);

  test(
    "Claude Code writes a file with its own tool in full access",
    () => writesAFile(CLAUDE),
    TURN_MS,
  );

  test("Codex runs a shell command in full access", () => runsAShellCommand(CODEX), TURN_MS);

  test("Codex writes a file with its own tool in full access", () => writesAFile(CODEX), TURN_MS);

  test(
    "a question Claude Code asks reaches the owner as a question, and the answer goes back",
    async () => {
      const { chat, events } = await chatWith(CLAUDE);
      const asked = blocked.next();
      const answered = asked.then((record) =>
        rig.server.call("activity.act", { id: record.id, action: record.actions?.[1]?.id }),
      );
      const { landed, run } = await rig.ask(
        chat,
        events,
        "Use your AskUserQuestion tool to ask me whether I prefer red or blue, as two options in that order. After I answer, reply with exactly the color I chose.",
      );

      await answered;
      expect(run.status, run.error).toBe("completed");
      expect(await asked).toMatchObject({ kind: "question", chat });
      expect(landed.at(-1)?.toLowerCase()).toContain("blue");
    },
    TURN_MS,
  );

  const inRepo = async (agent = CLAUDE) => {
    const opened = await chatWith(agent);

    writeFileSync(join(opened.folder, "notes.txt"), "alpha\nbeta\n");
    execFileSync(
      "sh",
      [
        "-c",
        "git init -q . && git add . && git -c user.name=nyte -c user.email=nyte@example.com commit -qm notes",
      ],
      { cwd: opened.folder },
    );

    return opened;
  };

  const untilLive = async (chat: IdChat, shown: string) => {
    for await (const { live: now } of rig.server.watch(
      "turns.watch",
      { chat },
      { signal: AbortSignal.any([rig.signal, AbortSignal.timeout(60_000)]) },
    )) {
      if (JSON.stringify(now ?? {}).includes(shown)) return;
    }
  };

  const readChildren = async (chat: IdChat) =>
    Promise.all(
      (await rig.server.call("chats.list", { parent: chat })).chats.map(async (row) => ({
        id: row.id,
        title: row.title,
        status: row.status ?? "completed",
        lines: await transcript(rig.server, row.id),
        edits: (await toolResults(rig, row.id)).flatMap((message) => message.edits ?? []).length,
      })),
    );

  test(
    "a file Claude Code changes with a shell command, and a subagent it leaves working, both show",
    async () => {
      const { chat, events, folder } = await inRepo();
      const asked = await rig.ask(
        chat,
        events,
        [
          "First run exactly this with the Bash tool: perl -pi -e s/beta/BETA/ notes.txt",
          `Then start ONE general-purpose subagent in the background with the Agent tool. Its job: run "sleep 8; perl -pi -e s/alpha/ALPHA/ notes.txt" with Bash, then answer SUBAGENT_DONE.`,
          "Then answer STARTED at once and end your turn. When the subagent reports, answer REPORTED.",
        ].join("\n"),
      );
      const during = await readChildren(chat);
      const reported = await settle(rig.server, chat, events);
      const [child] = await readChildren(chat);
      const edits = (await toolResults(rig, chat)).map(({ name, edits: made }) => [
        name,
        made?.map((edit) => `${edit.path.slice(folder.length)} +${edit.added} -${edit.removed}`),
      ]);

      expect(asked.run.status, asked.run.error).toBe("completed");
      expect(reported.run.status, reported.run.error).toBe("completed");
      expect(during.map((row) => row.status)).toEqual(["running"]);
      expect(child).toMatchObject({ status: "completed", edits: 1 });
      expect(child?.lines.at(-1)).toContain("SUBAGENT_DONE");
      expect(reported.landed.at(-1)).toContain("REPORTED");
      expect(edits).toContainEqual(["shell", ["/notes.txt +1 -1"]]);
      expect(edits).toContainEqual(["await", undefined]);
    },
    TURN_MS,
  );

  test(
    "an ultracode run shows its agents, outlives the idle limit and reports back",
    async () => {
      const { chat, events } = await chatWith({ ...CLAUDE, pick: () => "sonnet" });
      await rig.ask(
        chat,
        events,
        "ultracode: run exactly two agents in parallel in one phase called Check. Agent one runs `sleep 12` with Bash and answers ONE, agent two runs `sleep 15` and answers TWO. Start it, reply STARTED, end your turn. When it reports, reply REPORTED.",
      );
      const reported = await settle(rig.server, chat, events);
      const children = await readChildren(chat);

      expect(reported.landed.at(-1)).toContain("REPORTED");
      expect(
        children
          .map(({ title, status }) => [title, status].join(": "))
          .toSorted((a, b) => a.localeCompare(b)),
      ).toEqual(["Check: one: completed", "Check: two: completed"]);
      expect(children.every((child) => child.lines.some((line) => line.includes("sleep 1")))).toBe(
        true,
      );
    },
    TURN_MS,
  );

  test(
    "stopping Claude Code leaves its background subagent and command going",
    async () => {
      const { chat, events } = await inRepo();

      await sendTo(
        rig.server,
        chat,
        [
          "First run `sleep 14; echo COMMAND_DONE` with Bash using run_in_background: true.",
          'Then start ONE general-purpose subagent in the background with the Agent tool. Its job: run "sleep 10" with Bash, then answer SUBAGENT_DONE.',
          "Then run `sleep 60` yourself with Bash in the foreground.",
        ].join("\n"),
      );
      await expect
        .poll(async () => (await readChildren(chat)).map((row) => row.status), { timeout: 60_000 })
        .toEqual(["running"]);
      await untilLive(chat, "sleep 60");
      const { runs } = await rig.server.call("chats.read", { chat });

      await rig.server.call("runs.stop", { chat, run: runs[0]?.id ?? "run_" });
      await settle(rig.server, chat, events);
      const reported = await settle(rig.server, chat, events);

      expect(reported.run.status, reported.run.error).toBe("completed");
      expect(reported.landed.join("\n")).toContain("SUBAGENT_DONE");
      const last = await settle(rig.server, chat, events);

      expect(last.landed.some((line) => line.startsWith("assistant: job"))).toBe(true);
    },
    TURN_MS,
  );

  test(
    "a Codex subagent it leaves working shows, keeps its edits and starts a run with its report",
    async () => {
      const { chat, events } = await inRepo(CODEX);
      await rig.ask(
        chat,
        events,
        "Spawn one subagent whose task is: use apply_patch once to move notes.txt to moved.txt while changing beta to BETA in it, then run `sleep 8` in the shell, then answer SUBAGENT_DONE. Do NOT wait for it. Reply STARTED and end your turn. When you later get its report, reply REPORTED.",
      );
      const during = await readChildren(chat);
      const reported = await settle(rig.server, chat, events);
      const [child] = await readChildren(chat);

      expect(during.map((row) => row.status)).toEqual(["running"]);
      expect(child).toMatchObject({ status: "completed", edits: 2 });
      expect(reported.landed.join("\n")).toContain("SUBAGENT_DONE");
      expect(reported.landed.at(-1)).toContain("REPORTED");
    },
    TURN_MS,
  );

  test(
    "a file Codex makes and one it writes over are told apart, from a folder inside the repo",
    async () => {
      const folder = tempFolder();
      const cwd = join(folder, "app");

      execFileSync("git", ["init", "-q", folder]);
      mkdirSync(cwd);
      writeFileSync(join(cwd, "taken.txt"), "mine\n");
      const { chat, events } = await chatWith(CODEX, cwd);
      const { landed, run } = await rig.ask(
        chat,
        events,
        'Make ONE apply_patch call with two "*** Add File" sections: new.txt containing "new" and taken.txt containing "after". Overwrite taken.txt that way without reading or deleting it first. Then reply DONE.',
      );
      const signal = AbortSignal.any([rig.signal, AbortSignal.timeout(10_000)]);
      console.log(landed.join("\n"));
      let files: ReviewFile[] = [];

      for await (const view of rig.server.watch("review.watch", { folder: cwd }, { signal })) {
        files = view.files;
        break;
      }

      expect(run.status, run.error).toBe("completed");
      expect(readFileSync(join(cwd, "taken.txt"), "utf8")).toBe("after\n");
      expect(files.map(({ path, base, created }) => [path, base, created])).toEqual([
        ["new.txt", undefined, true],
        ["taken.txt", "mine\n", false],
      ]);
    },
    TURN_MS,
  );

  test(
    "Claude Code doesn't answer a message steered in just before a Stop, and hears of it with the next prompt",
    async () => {
      const { chat, events } = await inRepo();

      await sendTo(
        rig.server,
        chat,
        'First start ONE general-purpose subagent in the background with the Agent tool. Its job: run "sleep 25" with Bash, then answer SUBAGENT_DONE. Then run `sleep 60` yourself with Bash in the foreground.',
      );
      await untilLive(chat, "sleep 60");
      await sendTo(
        rig.server,
        chat,
        "The code word is PELICAN. Reply with it in capitals at once.",
      );
      const { runs } = await rig.server.call("chats.read", { chat });

      await rig.server.call("runs.stop", { chat, run: runs[0]?.id ?? "run_" });
      const { landed } = await rig.ask(chat, events, "What was the code word? One word only.");

      expect(
        (await transcript(rig.server, chat)).filter((line) => /^assistant:.*PELICAN/u.test(line)),
      ).toHaveLength(1);
      expect(landed.join("\n")).toContain("PELICAN");
    },
    TURN_MS,
  );

  test(
    "a command Codex leaves running shows, outlives the idle limit and starts a run when it ends",
    async () => {
      const { chat, events } = await inRepo(CODEX);
      const asked = await rig.ask(
        chat,
        events,
        "Start `sleep 14; echo COMMAND_DONE` in the shell as a background session: use a short yield time so it keeps running, don't wait for it and don't poll it. Reply STARTED and end your turn. When you later hear that it ended, reply REPORTED.",
      );
      const reported = await settle(rig.server, chat, events);

      expect(asked.landed.at(-1)).toContain("STARTED");
      expect(reported.landed[0]).toContain("COMMAND_DONE");
      expect(reported.landed.at(-1)).toContain("REPORTED");
    },
    TURN_MS,
  );

  test(
    "stopping Codex leaves its subagent going",
    async () => {
      const { chat, events } = await inRepo(CODEX);

      await sendTo(
        rig.server,
        chat,
        "This tests your subagents, so never run the command yourself. Use your tool to spawn one subagent whose task is: run `sleep 14` in the shell, then answer SUBAGENT_DONE. Then WAIT for it with your wait tool and reply with its answer.",
      );
      await expect
        .poll(async () => (await readChildren(chat)).map((row) => row.status), { timeout: 60_000 })
        .toEqual(["running"]);
      await untilLive(chat, "await");
      const { runs } = await rig.server.call("chats.read", { chat });

      await rig.server.call("runs.stop", { chat, run: runs[0]?.id ?? "run_" });
      await settle(rig.server, chat, events);
      expect((await readChildren(chat)).map((row) => row.status)).toEqual(["running"]);
      const reported = await settle(rig.server, chat, events);

      expect(reported.run.status, reported.run.error).toBe("completed");
      expect(reported.landed[0]).toContain("SUBAGENT_DONE");
    },
    TURN_MS,
  );

  test(
    "each harness lists the levels and modes it offers, and runs with them",
    async () => {
      const offers = Object.fromEntries(
        providers.flatMap(({ models }) =>
          models.map(({ id, modes, thinking }) => [id, { modes, thinking }]),
        ),
      );

      expect(offers["haiku"]?.modes).toEqual(["ultracode"]);
      expect(offers["gpt-6.3-astra"]).toMatchObject({
        modes: ["fast"],
        thinking: expect.arrayContaining(["ultra", "persistent"]),
      });
      const claude = await chatWith({ ...CLAUDE, pick: () => "haiku-ultracode" });
      const planned = await rig.ask(
        claude.chat,
        claude.events,
        "Is ultracode on in this session, by what your instructions say? Answer ON or OFF, nothing else.",
      );

      expect(planned.landed.at(-1)).toMatch(/\bON\b/u);
      const fast = await chatWith({ ...CODEX, pick: () => "gpt-6-sol-fast", thinking: "ultra" });
      const answered = await rig.ask(fast.chat, fast.events, "Reply with OK only.");

      expect(answered.run.status, answered.run.error).toBe("completed");
    },
    TURN_MS,
  );

  test.each([CLAUDE, CODEX])(
    "$provider compacts in its own session, still knows what was said, and lists its limits",
    async (agent) => {
      const { chat, events } = await chatWith(agent);

      await rig.ask(chat, events, "Remember the code word PELICAN and the number 42. Reply OK.");
      const { entry } = await rig.server.call("chats.compact", {
        chat,
        id: `entry_${randomUUIDv7()}`,
        instructions: "Keep the code word and the number.",
      });

      await settle(rig.server, chat, events);
      const { landed, run } = await rig.ask(
        chat,
        events,
        "What were the code word and the number? Answer in a few words.",
      );
      const { limits } = providers.find(({ id }) => id === agent.provider) ?? {};

      expect(entry.message.role).toBe("compaction");
      expect(run.status, run.error).toBe("completed");
      expect(landed.at(-1)).toContain("PELICAN");
      expect(landed.at(-1)).toContain("42");
      expect(limits?.windows.length).toBeGreaterThan(0);
    },
    TURN_MS,
  );
});
