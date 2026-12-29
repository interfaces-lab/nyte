import { expect, test, vi } from "vitest";
import { claudeCode } from "../src/harness/claude-code.ts";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { claudeModel, codexModel, FAKE_CLAUDE, FAKE_CODEX, tempFolder } from "./agents.ts";
import { followNewChat } from "./chats.ts";
import { fakeClaude } from "./fixtures/fake-claude-query.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";

test(
  "an idle Claude session stays open while viewed and resumes after release",
  async () => {
    const fake = fakeClaude();
    const rig = await startRig((link) => [
      harnessEngine({
        link,
        harnesses: [claudeCode({ executable: FAKE_CLAUDE, query: fake.query, uid: () => 501 })],
      }),
    ]);
    try {
      await rig.published((providers) => providers.some((p) => p.id === "claude-code"));
      const options = { model: claudeModel(), folder: tempFolder() };
      const watching = new AbortController();
      const left = await followNewChat(rig.server, watching.signal, options);
      const open = await rig.newChat(options);

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      await rig.ask(left.chat, left.events, "first");
      const away = fake.sessions.at(-1);
      await rig.ask(open.chat, open.events, "second");
      const viewed = fake.sessions.at(-1);

      if (away === undefined || viewed === undefined) throw new Error("Claude Code didn't start.");
      watching.abort();
      await expect(left.events.next()).rejects.toThrow("The watch ended before the test did.");
      await vi.advanceTimersByTimeAsync(119_999);
      expect(away.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await away.closing;
      expect(away.closed).toBe(true);
      await vi.advanceTimersByTimeAsync(359_999);
      expect(viewed.closed).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      await viewed.closing;
      expect(viewed.closed).toBe(true);
      vi.useRealTimers();

      const { run } = await rig.ask(open.chat, open.events, "again");

      expect(run.status).toBe("completed");
      expect(fake.sessions.at(-1)?.options.resume).toBe(viewed.id);
    } finally {
      vi.useRealTimers();
      await rig.stop();
    }
  },
  SERVER_START_MS,
);

test(
  "a Codex team stays completed when the last viewer leaves after two idle minutes",
  async () => {
    const harness = codex({ executable: FAKE_CODEX });
    const opened = vi.spyOn(harness, "open");
    const rig = await startRig((link) => [harnessEngine({ link, harnesses: [harness] })]);
    try {
      await rig.published((providers) => providers.some((p) => p.id === harness.id));
      const watching = new AbortController();
      const { chat, events } = await followNewChat(rig.server, watching.signal, {
        model: codexModel(),
        folder: tempFolder(),
      });

      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
      const first = await rig.ask(chat, events, "a team to message root");
      const second = await rig.ask(chat, events, "continue");

      expect(first.landed.at(-1)).toBe("assistant: The team is done.");
      expect(second.landed.at(-1)).toBe("assistant: Answered: continue");
      const session = opened.mock.settledResults[0];

      if (session?.type !== "fulfilled") throw new Error("Codex didn't start.");
      await vi.advanceTimersByTimeAsync(180_000);
      expect(session.value.hasExited).toBe(false);
      watching.abort();
      await expect(events.next()).rejects.toThrow("The watch ended before the test did.");
      vi.useRealTimers();

      await expect.poll(() => session.value.hasExited).toBe(true);
      const { chats } = await rig.server.call("chats.list", { parent: chat });

      expect(chats).toHaveLength(1);
      expect(chats[0]?.status ?? "completed").toBe("completed");
      expect((await rig.server.call("chats.read", { chat })).runs).toHaveLength(2);
      expect(opened).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
      opened.mockRestore();
      await rig.stop();
    }
  },
  SERVER_START_MS,
);
