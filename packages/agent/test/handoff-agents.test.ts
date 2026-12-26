import { randomUUIDv7 } from "node:crypto";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { StoreModel } from "@nyte-ai/sdk/server";
import { exited, tempFolder } from "./agents.ts";
import { settle } from "./chats.ts";
import { createFakeAgents } from "./fake-agents.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const agents = createFakeAgents();
const {
  claude: CLAUDE,
  codex: CODEX,
  antigravity: ANTIGRAVITY_AGENT,
  openCode: OPENCODE_AGENT,
} = agents;
const log: string[] = [];
let rig: Rig;

const openChat = (model: StoreModel) => rig.newChat({ model, folder: tempFolder() });

beforeAll(async () => {
  const moved = agents.acpFake("cold-moved", "cold-moved", {
    FAKE_ACP_RESUME: "resume",
    FAKE_ACP_EXIT_AFTER: "1",
  });

  rig = await startRig(() => agents.engines([...agents.familiar, moved], (line) => log.push(line)));
  await rig.published((providers) =>
    ["claude-code", "codex-cli", "antigravity", "opencode-acp", "cold-moved"].every((id) =>
      providers.some((provider) => provider.id === id),
    ),
  );
}, SERVER_START_MS);

afterAll(() => rig.stop());

test.each([
  { one: CLAUDE, other: ANTIGRAVITY_AGENT },
  { one: CODEX, other: OPENCODE_AGENT },
])(
  "a chat that moves from $one.name to $other.name and back goes on in its first session, told only what it missed",
  async ({ one, other }) => {
    const { chat, events } = await openChat(one.model);

    await rig.ask(chat, events, "first");
    const started = one.last();

    await rig.server.call("chats.update", { chat, model: other.model });
    await rig.ask(chat, events, "second");
    expect(other.last().text).toMatch(
      /^This conversation started in another session[\s\S]*User: first[\s\S]*second$/u,
    );

    await rig.server.call("chats.update", { chat, model: one.model });
    await rig.ask(chat, events, "third");
    expect(one.last().session).toBe(started.session);
    expect(one.last().text).toMatch(
      /^This conversation went on in another session since your last turn[\s\S]*User: second[\s\S]*third$/u,
    );
    expect(one.last().text).not.toContain("User: first");

    await rig.ask(chat, events, "fourth");
    expect(one.last()).toEqual({ session: started.session, text: "fourth" });
  },
);

test("an agent whose process has gone is resumed with what it missed while another had the chat", async () => {
  const cold = agents.acpAgent("cold-moved", { provider: "cold-moved", id: "m-fast" });
  const { chat, events } = await openChat(cold.model);

  await rig.ask(chat, events, "first");
  const started = cold.last();
  await exited(agents.acpCalls("cold-moved", "session/prompt").at(-1));

  await rig.server.call("chats.update", { chat, model: OPENCODE_AGENT.model });
  await rig.ask(chat, events, "second");
  await rig.server.call("chats.update", { chat, model: cold.model });
  await rig.ask(chat, events, "third");

  expect(agents.acpCalls("cold-moved", "session/resume").at(-1)?.params?.["sessionId"]).toBe(
    started.session,
  );
  expect(cold.last().session).toBe(started.session);
  expect(cold.last().text).toMatch(/^This conversation went on[\s\S]*User: second[\s\S]*third$/u);
});

test("a chat another agent compacted starts its first agent over, from the summary", async () => {
  const { chat, events } = await openChat(CLAUDE.model);

  await rig.ask(chat, events, "first");
  const started = CLAUDE.last();

  await rig.server.call("chats.update", { chat, model: CODEX.model });
  await rig.server.call("chats.compact", { chat, id: `entry_${randomUUIDv7()}` });
  await settle(rig.server, chat, events);
  await rig.server.call("chats.update", { chat, model: CLAUDE.model });
  await rig.ask(chat, events, "second");

  expect(CLAUDE.last().session).not.toBe(started.session);
  expect(CLAUDE.last().text).toMatch(/Summary of what came before: [\s\S]*second$/u);
});

test.each([
  { parent: CLAUDE, child: OPENCODE_AGENT, inside: false },
  { parent: CODEX, child: CLAUDE, inside: false },
  { parent: ANTIGRAVITY_AGENT, child: CODEX, inside: false },
  { parent: OPENCODE_AGENT, child: ANTIGRAVITY_AGENT, inside: true },
])(
  "$parent.name hands work to $child.name, and its call links the subagent it started",
  async ({ parent, child, inside }) => {
    const { chat, events } = await openChat(parent.model);
    const task = JSON.stringify({ task: "look around", model: child.model });
    const { landed, run } = await rig.ask(chat, events, `delegate ${task}`);
    const { chats } = await rig.server.call("chats.list", { parent: chat });
    const turn = (await rig.server.call("chats.read", { chat })).turns?.at(-1);
    const { steps } = await rig.server.call("work.list", { chat, turn: turn?.id ?? "entry_none" });
    const called = steps?.find((step) => step.kind === "tool");
    const shown = inside ? called?.calls?.[0] : called;

    expect(run.status, run.error).toBe("completed");
    expect(chats).toHaveLength(1);
    expect(child.last().text).toBe("look around");
    expect(shown).toMatchObject({ name: "delegate", outcome: "ok", child: chats[0]?.id });
    expect(called?.name).toBe(inside ? "codemode" : "delegate");
    expect(landed.at(-1)).toMatch(/^assistant: The report: \S/u);
  },
);
