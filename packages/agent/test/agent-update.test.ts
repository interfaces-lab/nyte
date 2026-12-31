import { chmodSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, onTestFinished, test } from "vitest";
import { harnessEngine } from "../src/harness/engine.ts";
import type { Harness } from "../src/harness/harness.ts";
import { CLAUDE_CLI } from "../src/harness/installation.ts";
import { tempFolder } from "./agents.ts";
import { sendTo } from "./chats.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";

test(
  "the owner updates an agent on the server's computer, not under a chat that uses it",
  { timeout: SERVER_START_MS },
  async () => {
    const home = tempFolder();
    const version = path.join(home, "version");
    const script = (name: string, body: string): string => {
      const file = path.join(home, name);

      writeFileSync(file, `#!/bin/sh\n${body}\n`);
      chmodSync(file, 0o755);

      return file;
    };

    writeFileSync(version, "2.1.4");
    script("claude", `cat '${version}'`);
    const installer = script("installer", `printf 2.2.0 > '${version}'`);
    const env = { HOME: home, PATH: `${home}:/usr/bin:/bin` };
    const prompted = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const harness: Harness = {
      id: "claude-code",
      name: "Claude Code",
      cli: CLAUDE_CLI,
      detect: async () => ({ kind: "ready", models: [{ id: "small", name: "Small" }] }),
      open: async () => ({
        id: "session",
        hasExited: false,
        configure: async () => undefined,
        async prompt(_input, sink) {
          prompted.resolve();
          await answer.promise;
          sink.writer.text("Done.");
        },
        steer: async () => false,
        interrupt: async () => answer.resolve(),
        close: async () => undefined,
      }),
    };
    const rig = await startRig((link) => [
      harnessEngine({
        link,
        harnesses: [harness],
        env,
        log: () => undefined,
        updates: {
          drainMs: 20,
          find: async () => ({
            command: "claude update",
            run: { kind: "command", file: installer, args: [], env },
            latest: async () => "2.2.0",
          }),
        },
      }),
    ]);

    onTestFinished(() => rig.stop());
    const update = () => rig.server.call("models.update_agent", { provider: "claude-code" });

    expect(await rig.published((agents) => agents.at(0)?.update !== undefined)).toMatchObject([
      { version: "2.1.4", update: { latest: "2.2.0", command: "claude update", runs: true } },
    ]);

    const { chat } = await rig.newChat({
      model: { provider: "claude-code", id: "small" },
      folder: home,
    });

    await sendTo(rig.server, chat, "work");
    await prompted.promise;
    expect(await update()).toEqual({});
    await rig.published((agents) => agents.at(0)?.update?.state === "failed");

    answer.resolve();
    await expect
      .poll(async () => (await rig.server.call("chats.read", { chat })).runs.at(-1)?.status)
      .toBe("completed");
    expect(await update()).toEqual({ version: "2.2.0" });
    const [agent] = await rig.published((listed) => listed.at(0)?.version === "2.2.0");

    expect(agent.update).toBeUndefined();
  },
);
