import { rmSync } from "node:fs";
import { afterAll, beforeAll, expect, test } from "vitest";
import type { StoreModel } from "@nyte-ai/sdk/server";
import { acpHarness } from "../src/acp/harness.ts";
import { harnessEngine } from "../src/harness/engine.ts";
import { watchBlocked } from "./agents.ts";
import { createFakeAgents } from "./fake-agents.ts";
import { SERVER_START_MS, startRig } from "./rig.ts";
import type { Rig } from "./rig.ts";

const agents = createFakeAgents();
const providers = [
  ...agents.familiar,
  agents.acpFake("v2", "V2", { FAKE_ACP_PROTOCOL: "2", FAKE_ACP_MODELS: "config" }),
  agents.acpFake("asking", "Asking", {}, { idleTimeoutMs: 100 }),
  agents.acpFake("silent", "Silent", {}, { idleTimeoutMs: 300 }),
];
const v2 = { provider: "v2", id: "oc/pro" };
let rig: Rig;
let blocked: ReturnType<typeof watchBlocked>;

beforeAll(async () => {
  rig = await startRig((link) => [
    harnessEngine({ kind: "acp", link, harnesses: providers.map(acpHarness) }),
  ]);
  blocked = watchBlocked(rig);
  await rig.published((listed) =>
    providers.every((agent) => listed.some((provider) => provider.id === agent.id)),
  );
}, SERVER_START_MS);

afterAll(async () => {
  blocked.stop();
  await rig.stop();
  rmSync(agents.dir, { recursive: true, force: true });
});

const question = "Which changes?";
const options = ["Enable caching in tests", "Cache DNS", "Document the ACL", "Override OS"];
const multi = {
  type: "array",
  title: question,
  items: { anyOf: options.map((title, index) => ({ title, const: String(index + 1) })) },
};
const choice = { type: "string", title: "Target", oneOf: [{ title: "Mobile", const: "ios" }] };

function form(properties: object, method = "elicitation/create", call?: object): string {
  return `form ${JSON.stringify({
    method,
    request: {
      message: "Choose an option.",
      mode: "form",
      requestedSchema: { type: "object", properties },
    },
    call,
  })}`;
}

async function pending(model: StoreModel, prompt: string) {
  const { chat, events } = await rig.newChat({ model });
  const shown = blocked.next();
  const done = rig.ask(chat, events, prompt);
  const record = await Promise.race([
    shown,
    done.then(({ landed }) => {
      throw new Error(`The prompt ended without asking: ${landed.join("\n")}`);
    }),
  ]);

  expect(record).toMatchObject({ kind: "question", chat, state: "blocked" });
  return { record, done, chat };
}

const nativeQuestion = {
  toolCallId: "call_1",
  title: "Running ask_question",
  rawInput: { questions: [{ question, options, is_multi_select: true }] },
};

test("a notification alone saves the explanation and question without inventing an answer", async () => {
  const { chat, events } = await rig.newChat({ model: agents.antigravity.model });
  const { landed, run } = await rig.ask(
    chat,
    events,
    `form ${JSON.stringify({ call: nativeQuestion })}`,
  );

  expect(run.status).toBe("completed");
  expect(blocked.records.some((record) => record.chat === chat)).toBe(false);
  expect(landed).toContain("assistant: Caching is already compiled in.");
  expect(landed).toContainEqual(expect.stringContaining("assistant: ask_question "));
  expect(landed.at(-1)).toMatch(/^tool unknown:/u);
});

test("Antigravity shows one multi-select, saves its context, and gets option IDs and free text", async () => {
  const model = agents.antigravity.model;
  const { record, done, chat } = await pending(
    model,
    form(
      { q1: multi, q1_other: { type: "string", title: "Other" } },
      "elicitation/create",
      nativeQuestion,
    ),
  );

  expect(agents.acpCalls(model.provider, "initialize").at(-1)?.params).toMatchObject({
    clientCapabilities: { elicitation: { form: {} } },
  });
  expect(record.questions).toMatchObject([
    { question, multiple: true, options: options.map((label) => ({ label })) },
  ]);
  const view = await rig.server.call("chats.read", { chat });
  expect(view.turns?.at(-1)?.steps).toContainEqual(
    expect.objectContaining({ kind: "text", text: "Caching is already compiled in." }),
  );
  await rig.server.call("activity.act", {
    id: record.id,
    answers: [["Enable caching in tests", "Document the ACL", "Keep production unchanged"]],
  });
  const { landed, run } = await done;

  expect(run.status).toBe("completed");
  expect(landed).toEqual([
    expect.stringMatching(/^user: form /u),
    "assistant: Caching is already compiled in.",
    expect.stringMatching(/^assistant: question /u),
    "tool ok: Which changes?: Enable caching in tests, Document the ACL, Keep production unchanged",
    expect.stringMatching(/^assistant: received /u),
  ]);
  expect(agents.acpCalls(model.provider).findLast((call) => call.result)?.result).toEqual({
    action: "accept",
    content: { q1: ["1", "3"], q1_other: "Keep production unchanged" },
  });
});

test.each(["session/elicitation", "_session/elicitation"])(
  "OpenCode sends custom text through the %s fallback",
  async (method) => {
    const model = agents.openCode.model;
    const { record, done } = await pending(
      model,
      form(
        { q0: choice, q0_custom: { type: "string", description: "Type your own answer" } },
        method,
      ),
    );
    expect(record.questions).toMatchObject([{ options: [{ label: "Mobile" }] }]);
    await rig.server.call("activity.act", { id: record.id, answers: [["Desktop"]] });
    expect((await done).run.status).toBe("completed");
    expect(agents.acpCalls(model.provider).findLast((call) => call.result)?.result).toEqual({
      action: { action: "accept", content: { q0_custom: "Desktop" } },
    });
  },
);

test("v2 advertises forms and returns typed fields in a single reply", async () => {
  const { record, done } = await pending(v2, form({ target: choice, count: { type: "integer" } }));
  expect(agents.acpCalls(v2.provider, "initialize").at(-1)?.params).toMatchObject({
    capabilities: { elicitation: { form: {} } },
  });
  await rig.server.call("activity.act", { id: record.id, answers: [["Mobile"], ["3"]] });
  expect((await done).run.status).toBe("completed");
  expect(agents.acpCalls(v2.provider).findLast((call) => call.result)?.result).toEqual({
    action: "accept",
    content: { target: "ios", count: 3 },
  });
});

test("an unsupported form is declined without prompting", async () => {
  const { chat, events } = await rig.newChat({ model: v2 });
  const { run } = await rig.ask(chat, events, form({ upload: { type: "_upload" } }));
  expect(run.status).toBe("completed");
  expect(blocked.records.some((record) => record.chat === chat)).toBe(false);
  expect(agents.acpCalls(v2.provider).findLast((call) => call.result)?.result).toEqual({
    action: "decline",
  });
});

test("Stop withdraws a pending v2 form without sending an answer", async () => {
  const { record, chat, done } = await pending(v2, form({ target: choice }));
  if (!record.run) throw new Error("The form has no run.");

  await rig.server.call("runs.stop", { chat, run: record.run });
  await done;
  const view = await rig.server.call("chats.read", { chat });
  expect(view.runs?.at(-1)?.status).toBe("stopped");
  await expect(
    rig.server.call("activity.act", { id: record.id, answers: [["Mobile"]] }),
  ).rejects.toMatchObject({
    code: "not_found",
  });
});

test("the idle timeout pauses until the owner dismisses the form", async () => {
  const model = { provider: "asking", id: "m-fast" };
  const { record, done } = await pending(model, form({ target: choice }));
  const silent = await rig.newChat({ model: { provider: "silent", id: "m-fast" } });
  expect((await rig.ask(silent.chat, silent.events, "silent")).run.status).toBe("failed");
  await rig.server.call("activity.act", { id: record.id, dismiss: true });
  expect((await done).run.status).toBe("completed");
  expect(agents.acpCalls(model.provider).findLast((call) => call.result)?.result).toEqual({
    action: "cancel",
  });
});
