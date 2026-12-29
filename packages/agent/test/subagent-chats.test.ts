import { expect, test } from "vitest";
import { codex } from "../src/harness/codex.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { subagentChats } from "../src/harness/subagent-chats.ts";
import type { Link } from "../src/link.ts";
import { codexModel, FAKE_CODEX, tempFolder } from "./agents.ts";
import { transcript } from "./chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";

test(
  "a restart keeps a finished subagent's reply while delivery is pending",
  async () => {
    const connected = Promise.withResolvers<Link>();
    const rig = await startRig((link) => {
      connected.resolve(link);

      return [harnessEngine({ link, harnesses: [codex({ executable: FAKE_CODEX })] })];
    });

    try {
      await rig.published((providers) => providers.some((p) => p.id === "codex-cli"));
      const { chat, events } = await rig.newChat({ model: codexModel(), folder: tempFolder() });

      await rig.ask(chat, events, "first");
      const delegate = subagentChats({
        link: await connected.promise,
        chat,
        name: "Codex",
        stop: async () => undefined,
        signal: rig.signal,
        log: (line) => rig.log.push(line),
      });
      const child = delegate("one", { title: "Read", task: "Look around", background: true });
      const id = await child.opened;

      if (id === undefined) throw new Error("The subagent didn't start.");
      child.writer.text("I found the file.");
      await child.finished?.(undefined);
      await rig.test.restart();
      const { server } = rig.test;

      expect((await server.call("chats.read", { chat: id })).runs).toMatchObject([
        { status: "completed" },
      ]);
      expect(await transcript(server, id)).toContain("assistant: I found the file.");
      await expect
        .poll(() => transcript(server, chat))
        .toContain(`user from ${id}: I found the file.`);
    } finally {
      await rig.stop();
    }
  },
  SERVER_START_MS,
);
