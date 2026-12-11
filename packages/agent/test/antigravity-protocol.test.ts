import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { describe, expect, test } from "vitest";
import { extractAntigravityModels } from "../src/acp/antigravity-auth.ts";
import {
  buildAntigravityAcpArgs,
  buildAntigravityEnv,
  parseAntigravityVersion,
  versionAtLeast,
} from "../src/acp/antigravity-install.ts";
import {
  classifyAntigravityStepError,
  inspectAntigravityTurnOutcome,
  snapshotAntigravityStepIndex,
} from "../src/acp/antigravity-outcome.ts";
import {
  buildPermissionPrompt,
  makeAntigravityReadRepair,
  normalizeAntigravityToolUpdate,
  parseAntigravityElicitation,
} from "../src/acp/antigravity-protocol.ts";
import { parseAntigravityUsageJson } from "../src/acp/antigravity-usage.ts";

describe("antigravity install and env", () => {
  test("parses versions and checks minimums", () => {
    expect(parseAntigravityVersion("agy 1.5.27")).toEqual([1, 5, 27]);
    expect(parseAntigravityVersion("agy_acp_server_1.5.1")).toEqual([1, 5, 1]);
    expect(versionAtLeast("1.5.27", "1.5.1")).toBe(true);
    expect(versionAtLeast("1.5.0", "1.5.1")).toBe(false);
    expect(versionAtLeast("1.5.22", "1.5.22")).toBe(true);
  });

  test("scrubs Electron env vars and forces AGY_CLI_DISABLE_AUTO_UPDATE=true", () => {
    const env = buildAntigravityEnv(
      {
        PATH: "/usr/bin",
        ELECTRON_RUN_AS_NODE: "1",
        CHROME_CRASHPAD_PIPE_NAME: "/tmp/crashpad",
        AGY_CLI_DISABLE_AUTO_UPDATE: "1",
        DISPLAY: ":0",
      },
      { treeTag: "worker/session-1", headlessAuth: true },
    );

    expect(env.AGY_CLI_DISABLE_AUTO_UPDATE).toBe("true");
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined();
    expect(env.CHROME_CRASHPAD_PIPE_NAME).toBeUndefined();
    expect(env.DISPLAY).toBeUndefined();
    expect(env.NYTE_TREE).toBe("worker/session-1");
    expect(env.SSH_CONNECTION).toBeDefined();
  });

  test("starts agy acp with --dangerously-skip-permissions by default", () => {
    expect(buildAntigravityAcpArgs()).toEqual(["acp", "--dangerously-skip-permissions"]);
    expect(buildAntigravityAcpArgs("/tmp/agy.log")).toEqual([
      "acp",
      "--dangerously-skip-permissions",
      "--log-file",
      "/tmp/agy.log",
    ]);
  });
});

describe("antigravity SQLite outcome inspection", () => {
  test("detects quota exhaustion, invalid thinking signature, and 403 verification from SQLite", () => {
    const root = mkdtempSync(path.join(tmpdir(), "nyte-agy-outcome-"));
    try {
      const convDir = path.join(root, "antigravity-acp", "conversations");
      mkdirSync(convDir, { recursive: true });
      const sessionId = "sess-sqlite-1";
      const dbPath = path.join(convDir, `${sessionId}.db`);

      const db = new DatabaseSync(dbPath);
      db.exec("CREATE TABLE steps (idx INTEGER PRIMARY KEY, step_type INTEGER, step_payload BLOB)");
      db.prepare("INSERT INTO steps VALUES (1, 15, ?)").run(Buffer.from("ok"));
      db.close();

      const before = snapshotAntigravityStepIndex(root, sessionId);
      expect(before).toBe(1);

      const db2 = new DatabaseSync(dbPath);
      db2
        .prepare("INSERT INTO steps VALUES (2, 17, ?)")
        .run(
          Buffer.from(
            "Error 429, Message: Quota exceeded. Resets in 4m30s., Status: RESOURCE_EXHAUSTED, details: [reason:QUOTA_EXHAUSTED]",
          ),
        );
      db2.close();

      const now = Date.UTC(2026, 5, 1, 12, 0, 0);
      const quota = inspectAntigravityTurnOutcome({
        geminiHome: root,
        sessionId,
        baselineIndex: before,
        turnStartIndex: before,
        stopReason: "end_turn",
        nowMs: now,
      });
      expect(quota?.kind).toBe("usage_limit");
      expect(quota?.code).toBe("RESOURCE_EXHAUSTED");
      expect(quota?.resetAt).toBe(new Date(now + 270_000).toISOString());
      expect(quota?.sessionDisposition).toBe("reusable");

      const poisoned = classifyAntigravityStepError(
        "end_turn",
        "messages.4.content.0.thinking.signature: Field required",
        false,
      );
      expect(poisoned?.code).toBe("INVALID_THINKING_SIGNATURE");
      expect(poisoned?.sessionDisposition).toBe("broken");

      const verify = classifyAntigravityStepError(
        "end_turn",
        JSON.stringify({
          error: {
            code: 403,
            status: "PERMISSION_DENIED",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                domain: "cloudcode-pa.googleapis.com",
                reason: "VALIDATION_REQUIRED",
                metadata: { validation_url: "https://accounts.google.com/verify" },
              },
            ],
          },
        }),
        false,
      );
      expect(verify?.kind).toBe("permission_error");
      expect(verify?.verificationUrl).toBe("https://accounts.google.com/verify");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("antigravity usage limits parsing", () => {
  test("parses agy usage --json groups and skips untouched epoch-0 resets", () => {
    const sample = JSON.stringify({
      status: "SUCCESS",
      command: {
        name: "usage",
        data: {
          groups: [
            {
              name: "Gemini",
              buckets: [
                {
                  id: "gem-5h",
                  window: "5h",
                  remaining_fraction: 0.72,
                  reset_time: "2026-12-10T18:00:00Z",
                },
                {
                  id: "gem-weekly",
                  window: "weekly",
                  remaining_fraction: 1,
                  reset_time: "1970-01-01T00:00:00Z",
                },
              ],
            },
            {
              name: "Claude / GPT",
              buckets: [
                {
                  id: "cg-5h",
                  window: "5h",
                  remaining_fraction: 0.1,
                  reset_time: "2026-12-10T17:00:00Z",
                },
              ],
            },
          ],
        },
      },
    });

    const parsed = parseAntigravityUsageJson(sample, 1_700_000_000_000);
    expect(parsed?.observed_at).toBe(1_700_000_000_000);
    expect(parsed?.windows).toEqual([
      {
        id: "gem-5h",
        label: "Gemini · 5-hour",
        used_percent: 28,
        resets_at: Date.parse("2026-12-10T18:00:00Z"),
        window_minutes: 300,
      },
      {
        id: "gem-weekly",
        label: "Gemini · Weekly",
        used_percent: 0,
        resets_at: undefined,
        window_minutes: 10_080,
      },
      {
        id: "cg-5h",
        label: "Claude / GPT · 5-hour",
        used_percent: 90,
        resets_at: Date.parse("2026-12-10T17:00:00Z"),
        window_minutes: 300,
      },
    ]);
  });
});

describe("antigravity protocol normalizations", () => {
  test("normalizes shell output, flips non-zero exitCode to failed, and bounds large payloads", () => {
    const bigOut = "x".repeat(12_000);
    const normalized = normalizeAntigravityToolUpdate({
      toolCallId: "sh-1",
      title: "Run command",
      kind: "execute",
      status: "completed",
      rawInput: { CommandLine: "npm test", Cwd: "/tmp/repo", toolSummary: "drop me" },
      rawOutput: { combinedOutput: bigOut, exitCode: 2 },
    });

    expect(normalized?.name).toBe("shell");
    expect(normalized?.status).toBe("failed");
    expect(normalized?.input).toEqual({ command: "npm test", cwd: "/tmp/repo" });
    expect(normalized?.outputText).toContain("[Earlier output truncated]");
    expect(normalized?.outputText).toContain("Exit code 2.");
  });

  test("repairs subagent client_view_file calls after fs/read_text_file", () => {
    const repair = makeAntigravityReadRepair();
    repair.recordRead("/tmp/repo/a.ts");

    const tool = normalizeAntigravityToolUpdate({
      toolCallId: "v-1",
      title: "client_view_file",
      kind: "read",
      status: "in_progress",
      rawInput: { path: "/tmp/repo/a.ts" },
    });

    expect(tool).toBeDefined();
    expect(tool !== undefined && repair.repair(tool).status).toBe("completed");
  });

  test("surfaces agy.security.warning and sorts q1..q10 elicitation fields with _other folding", () => {
    const perm = buildPermissionPrompt({
      sessionId: "s1",
      toolCall: {
        toolCallId: "call-9",
        title: "Run shell",
        rawInput: { CommandLine: "rm -rf build" },
      },
      options: [
        { optionId: "once", name: "Allow once", kind: "allow_once" },
        {
          optionId: "always",
          name: "Allow always",
          kind: "allow_always",
          _meta: {
            "agy.security.warning": { message: "Allows arbitrary commands in this thread." },
          },
        },
        { optionId: "deny", name: "Deny", kind: "reject_once" },
      ],
    });
    expect(perm.text).toContain("Warning: Allows arbitrary commands in this thread.");
    expect(perm.actions.map((a) => a.id)).toEqual([
      "allow_once",
      "allow_always",
      "reject_once",
      "cancel",
    ]);

    const fields = parseAntigravityElicitation({
      mode: "form",
      message: "3 questions",
      requestedSchema: {
        properties: {
          q10: { type: "string", title: "Tenth?" },
          q2: { type: "array", title: "Pick tools", items: { enum: ["a", "b"] } },
          q2_other: { type: "string", title: "Other" },
          q1: { type: "string", title: "First?" },
        },
      },
    });
    expect(fields?.map((f) => f.id)).toEqual(["q1", "q2", "q10"]);
    expect(fields?.[1]?.multiSelect).toBe(true);
    expect(fields?.[1]?.otherFieldId).toBe("q2_other");
  });
});

test("the catalog uses the session's thinking level and the installed agent's steering support", () => {
  const opened = {
    sessionId: "session",
    configOptions: [
      { id: "thought_level", currentValue: "High", options: [{ value: "low" }, { value: "high" }] },
    ],
    models: { availableModels: [{ modelId: "model", name: "Model" }] },
  };
  const catalog = (version: string) =>
    extractAntigravityModels(opened, { protocolVersion: 1, agentInfo: { version } });

  expect(catalog("1.4.0")).toMatchObject([{ default_thinking: "high", steer: false }]);
  expect(catalog("1.5.0")).toMatchObject([{ steer: true }]);
});
