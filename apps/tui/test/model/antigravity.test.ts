import type { ModelsView } from "@nyte-ai/sdk/server";
import { expect, test } from "bun:test";
import { deriveScreen } from "../../src/model/screen.ts";
import { answered, change, chatEvent, fresh, play, run } from "./fixture.ts";

test("a continuation run streams live text and status on the latest turn before its first entry lands", () => {
  const contRunId = "run_00000000-0000-7000-8000-000000000002";
  const continued = play(
    fresh({ created: true }),
    chatEvent(
      change({
        snapshot: true,
        head: 2,
        turns: [answered(1, "schedule it", { entry: 2, text: "scheduled" })],
        runs: [
          run("completed", { created_at: "2026-12-09T10:00:00Z" }),
          run("running", { id: contRunId, created_at: "2026-12-09T10:01:00Z" }),
        ],
        live: {
          run: contRunId,
          whole: true,
          items: [{ id: "reply-2", kind: "text", offset: 0, text: "woke up", fresh: true }],
        },
      }),
    ),
  ).state;

  const screen = deriveScreen(continued);
  const latest = screen.transcript.turns.at(-1);

  expect(screen.working).toBe("running");
  expect(latest?.status?.kind).toBe("working");
  expect(
    latest?.blocks.some((block) => block.kind === "text" && block.live && block.text === "woke up"),
  ).toBe(true);
});

test("open followed by paste keeps the sign-in link visible and refreshes models when done", () => {
  const pasting = play(
    fresh({ browser: "elsewhere" }),
    { kind: "login-started", id: "login_agy", provider: "antigravity" },
    {
      kind: "login-step",
      id: "login_agy",
      step: { type: "open", url: "https://accounts.google.com/o/oauth2/auth" },
    },
    {
      kind: "login-step",
      id: "login_agy",
      step: {
        type: "paste",
        message: "Paste the Google sign-in code:",
        placeholder: "4/0A...",
      },
    },
  ).state;

  const dialog = deriveScreen(pasting).dialog;

  expect(dialog).toMatchObject({
    kind: "prompt",
    placeholder: "4/0A...",
  });
  expect(dialog?.status).toContain("https://accounts.google.com/o/oauth2/auth");
  expect(dialog?.status).toContain("Paste the Google sign-in code:");

  const done = play(pasting, { kind: "login-step", id: "login_agy", step: { type: "done" } });

  expect(done.state.dialog).toBeNull();
  expect(done.effects).toContainEqual({ kind: "list-models" });
});

test("agent providers show sign-in, sign-out and limits without rename or switch items", () => {
  const catalog: ModelsView = {
    connected: true,
    default: {},
    listings: [],
    providers: [
      {
        id: "antigravity",
        name: "Antigravity",
        agent: true,
        configured: true,
        sign_in: [{ method: "oauth", name: "Google account", subscription: true }],
        accounts: [{ id: "google", label: "Google account", method: "oauth", active: true }],
        limits: {
          observed_at: 1_700_000_000_000,
          windows: [{ id: "gem-5h", label: "Gemini · 5-hour", used_percent: 28 }],
        },
        models: [
          {
            id: "gemini-3.1-pro",
            name: "Gemini 3.1 Pro",
            context_window: 1_000_000,
            max_tokens: 65_536,
          },
        ],
      },
    ],
  };

  const opened = play(
    fresh(),
    { kind: "open", dialog: "accounts" },
    { kind: "models-listed", catalog },
    { kind: "accept" },
  ).state;
  const dialog = deriveScreen(opened).dialog;

  expect(dialog?.kind).toBe("list");
  expect(dialog?.status).toBe("Gemini · 5-hour 28% used");
  expect(dialog?.kind === "list" ? dialog.items.map((item) => item.id) : []).toEqual([
    "login:oauth",
    "remove:google",
  ]);
});
