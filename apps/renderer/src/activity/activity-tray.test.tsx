import type { ActivityRecord, ChatsRow } from "@nyte-ai/sdk/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { useSaveSecret } from "./secrets-state.ts";
import {
  ActivityTray,
  activityKindBadge,
  blockedActivities,
  dockView,
  groupMark,
  parseQuestionRecord,
  parseSecretRecord,
  resolveQuestionActPayload,
  stepDock,
  subagentTasks,
  taskEnded,
} from "./index.ts";

function record(overrides: Partial<ActivityRecord> = {}): ActivityRecord {
  return {
    id: "act_1",
    app: "nyte",
    state: "blocked",
    kind: "permission",
    title: "Run shell command",
    msg: "Allow running pnpm test?",
    ...overrides,
  };
}

function chatRow(overrides: Partial<ChatsRow> = {}): ChatsRow {
  return {
    id: "chat_sub_1",
    title: "Explore repo",
    parent: "chat_1",
    created_at: "2026-01-01T00:00:00Z",
    updated_at: "2026-01-01T00:00:00Z",
    sequence: "1",
    status: "running",
    ...overrides,
  };
}

describe("blockedActivities", () => {
  test("keeps only blocked records for the active chat, global scope, or child chats", () => {
    const records: readonly ActivityRecord[] = [
      record({ id: "global_blocked", chat: undefined, state: "blocked" }),
      record({ id: "chat_blocked", chat: "chat_1", state: "blocked" }),
      record({ id: "child_blocked", chat: "chat_sub_1", state: "blocked" }),
      record({ id: "other_chat_blocked", chat: "chat_2", state: "blocked" }),
      record({ id: "chat_working", chat: "chat_1", state: "working" }),
      record({ id: "chat_done", chat: "chat_1", state: "done" }),
      record({ id: "global_error", chat: undefined, state: "error" }),
    ];

    expect(blockedActivities(records, "chat_1").map((item) => item.id)).toEqual([
      "global_blocked",
      "chat_blocked",
    ]);
    expect(
      blockedActivities(records, "chat_1", new Set(["chat_sub_1"])).map((item) => item.id),
    ).toEqual(["global_blocked", "chat_blocked", "child_blocked"]);
    expect(blockedActivities(records, undefined).map((item) => item.id)).toEqual([
      "global_blocked",
    ]);
  });
});

describe("activityKindBadge", () => {
  test("maps each activity kind to its icon and label", () => {
    expect(activityKindBadge("permission")).toEqual({ icon: "shield", label: "Permission" });
    expect(activityKindBadge("question")).toEqual({
      icon: "bubble-question",
      label: "Question",
    });
    expect(activityKindBadge("auth")).toEqual({ icon: "key", label: "Auth" });
    expect(activityKindBadge("secret")).toEqual({ icon: "lock", label: "Secret" });
    expect(activityKindBadge(undefined)).toEqual({ icon: "warning", label: "Action needed" });
  });
});

describe("question-dock & parsing", () => {
  test("parses structured JSON questionnaire payloads and steps through multi-question flow", () => {
    const structuredRecord = record({
      id: "act_q_multi",
      chat: "chat_1",
      kind: "question",
      title: "Setup",
      msg: JSON.stringify({
        questions: [
          {
            header: "Runtime",
            question: "Which runtime?",
            options: [
              { label: "Node", description: "LTS" },
              { label: "Bun", description: "Fast" },
            ],
          },
          {
            header: "Extras",
            question: "Pick tools",
            multiple: true,
            options: [
              { label: "Lint", description: "" },
              { label: "Test", description: "" },
            ],
          },
        ],
      }),
    });

    const parsed = parseQuestionRecord(structuredRecord);
    expect(parsed.structured).toBe(true);
    expect(parsed.questions).toHaveLength(2);

    const view1 = dockView([parsed], [], { kind: "idle" });
    expect(view1?.last).toBe(false);

    const step1 = stepDock(view1!, [], { kind: "select", label: "Node" });
    expect(step1.outcome).toEqual({ kind: "kept" });

    const view1Selected = dockView([parsed], step1.drafts, { kind: "idle" });
    const stepNext = stepDock(view1Selected!, step1.drafts, {
      kind: "advance",
      document: undefined,
    });
    expect(stepNext.outcome).toEqual({ kind: "next" });

    const view2 = dockView([parsed], stepNext.drafts, { kind: "idle" });
    expect(view2?.last).toBe(true);
    const stepMulti1 = stepDock(view2!, stepNext.drafts, { kind: "select", label: "Lint" });
    const view2b = dockView([parsed], stepMulti1.drafts, { kind: "idle" });
    const stepMulti2 = stepDock(view2b!, stepMulti1.drafts, { kind: "select", label: "Test" });
    const view2c = dockView([parsed], stepMulti2.drafts, { kind: "idle" });
    const stepSend = stepDock(view2c!, stepMulti2.drafts, { kind: "advance", document: undefined });

    expect(stepSend.outcome).toEqual({ kind: "send", answers: [["Node"], ["Lint", "Test"]] });
    if (stepSend.outcome.kind === "send") {
      expect(resolveQuestionActPayload(parsed, stepSend.outcome.answers)).toEqual({
        id: "act_q_multi",
        text: JSON.stringify({ answers: [["Node"], ["Lint", "Test"]] }),
      });
    }
  });

  test("maps plain action-backed question to action ID on submit", () => {
    const actionQuestion = parseQuestionRecord(
      record({
        id: "act_q_actions",
        kind: "question",
        title: "Deploy target",
        msg: "Where should this deploy?",
        actions: [
          { id: "staging", label: "Staging" },
          { id: "prod", label: "Production" },
        ],
      }),
    );

    expect(actionQuestion.structured).toBe(false);
    expect(resolveQuestionActPayload(actionQuestion, [["Production"]])).toEqual({
      id: "act_q_actions",
      action: "prod",
    });
  });

  test("parses structured secret payload with URL and reason", () => {
    const parsed = parseSecretRecord(
      record({
        id: "act_secret_json",
        kind: "secret",
        title: "GitHub Token",
        msg: JSON.stringify({
          label: "GITHUB_TOKEN",
          reason: "Needed to query PR status",
          url: "https://github.com/settings/tokens",
        }),
      }),
    );

    expect(parsed.request.label).toBe("GITHUB_TOKEN");
    expect(parsed.request.reason).toBe("Needed to query PR status");
    expect(parsed.request.url).toBe("https://github.com/settings/tokens");
  });
});

describe("task-list & subagent helpers", () => {
  test("computes taskEnded, groupMark, and subagentTasks ordering", () => {
    expect(taskEnded("done")).toBe(true);
    expect(taskEnded("failed")).toBe(true);
    expect(taskEnded("working")).toBe(false);
    expect(groupMark(["done", "working", "waiting"])).toBe("waiting");
    expect(groupMark(["done", "failed"])).toBe("failed");

    const tasks = subagentTasks(
      [
        chatRow({ id: "sub_done", title: "Done worker", status: "completed" }),
        chatRow({ id: "sub_run", title: "Active worker", status: "running" }),
        chatRow({ id: "sub_wait", title: "Blocked worker", status: "running" }),
        chatRow({ id: "other_parent", parent: "chat_2", title: "Other" }),
      ],
      "chat_1",
      new Set(["sub_wait"]),
    );

    expect(tasks.map((task) => [task.id, task.state])).toEqual([
      ["sub_wait", "waiting"],
      ["sub_run", "working"],
      ["sub_done", "done"],
    ]);
  });
});

describe("ActivityTray rendering", () => {
  test("renders nothing when no blocked records or subagents match", () => {
    const html = renderToStaticMarkup(
      <ActivityTray
        records={[
          record({ id: "act_other", chat: "chat_2", state: "blocked" }),
          record({ id: "act_work", chat: "chat_1", state: "working" }),
        ]}
        chatId="chat_1"
        onAct={vi.fn(async () => undefined)}
      />,
    );

    expect(html).toBe("");
  });

  test("renders desktop ApprovalTray for permission records with actions", () => {
    const html = renderToStaticMarkup(
      <ActivityTray
        records={[
          record({
            id: "act_perm",
            chat: "chat_1",
            kind: "permission",
            title: "Allow tool",
            msg: "Write to README.md",
            actions: [
              { id: "allow", label: "Allow Once" },
              { id: "deny", label: "Deny" },
            ],
          }),
        ]}
        chatId="chat_1"
        onAct={vi.fn(async () => undefined)}
      />,
    );

    expect(html).toContain('data-part="ask/approval"');
    expect(html).toContain('data-testid="activity-card"');
    expect(html).toContain('data-record-id="act_perm"');
    expect(html).toContain("Allow tool");
    expect(html).toContain("Write to README.md");
    expect(html).toContain('data-testid="activity-action"');
    expect(html).toContain('data-action-id="allow"');
    expect(html).toContain('data-action-id="deny"');
    expect(html).toContain("Allow Once");
    expect(html).toContain("Deny");
    expect(html).not.toContain('data-testid="activity-text-input"');
  });

  test("renders desktop QuestionTray (text input) and SecretTray (password + lifetime) together", () => {
    const html = renderToStaticMarkup(
      <ActivityTray
        records={[
          record({
            id: "act_q",
            chat: "chat_1",
            kind: "question",
            title: "Branch name",
            msg: "Which branch should be targeted?",
            actions: [],
          }),
          record({
            id: "act_secret",
            chat: undefined,
            kind: "secret",
            title: "API key",
            msg: "Enter token",
          }),
        ]}
        chatId="chat_1"
        onAct={vi.fn(async () => undefined)}
      />,
    );

    expect(html).toContain('data-part="ask/question"');
    expect(html).toContain('data-part="ask/secret"');
    expect(html).toContain('data-record-id="act_q"');
    expect(html).toContain('data-record-id="act_secret"');
    expect(html).toContain("Which branch should be targeted?");
    expect(html).toContain("Delete after 24 hours");
    expect(html).toContain('data-testid="activity-text-input"');
    expect(html).toContain('data-testid="activity-submit"');
    expect(html).toContain('type="text"');
    expect(html).toContain('type="password"');
  });

  test("renders AgentsTray pill when subagents are present", () => {
    const html = renderToStaticMarkup(
      <ActivityTray
        records={[]}
        chatId="chat_1"
        chats={[chatRow({ id: "sub_1", parent: "chat_1", title: "Subtask 1", status: "running" })]}
        onAct={vi.fn(async () => undefined)}
        onSelectChat={vi.fn()}
        onStopChat={vi.fn(async () => undefined)}
      />,
    );

    expect(html).toContain("Agents");
    expect(html).toContain("1 active");
  });
});

test.each([1, 3, 7, 30, null] as const)(
  "secret retention reaches activity.act for %s days",
  (days) => {
    const onAct = vi.fn(async () => {});
    let save: ReturnType<typeof useSaveSecret> | undefined;
    function Form() {
      save = useSaveSecret(onAct);
      return null;
    }
    renderToStaticMarkup(<Form />);
    save?.mutate({ target: parseSecretRecord(record({ kind: "secret" })), value: "dummy", days });
    expect(onAct).toHaveBeenCalledWith({
      id: "act_1",
      text: "dummy",
      ...(days === null ? {} : { days }),
    });
  },
);

test("questionnaires use typed choices and can be dismissed without sending a reply", () => {
  const question = parseQuestionRecord(
    record({
      kind: "question",
      questions: [
        {
          question: "Pick tasks",
          multiple: true,
          options: [{ label: "Test" }, { label: "Build" }],
        },
      ],
      late: true,
      actions: [],
    }),
  );
  expect(question.late).toBe(true);
  expect(question.questions[0]?.options[0]?.label).toBe("Test");
  expect(resolveQuestionActPayload(question, [["Test", "Build"]])).toEqual({
    id: question.id,
    answers: [["Test", "Build"]],
  });
  expect(resolveQuestionActPayload(question, null)).toEqual({ id: question.id, dismiss: true });
});

test("a typed choice cannot silently pick the first offered action", () => {
  const question = parseQuestionRecord(
    record({
      kind: "question",
      actions: [
        { id: "yes", label: "Yes" },
        { id: "no", label: "No" },
      ],
    }),
  );
  expect(resolveQuestionActPayload(question, [["not a choice"]])).toBeUndefined();
});
