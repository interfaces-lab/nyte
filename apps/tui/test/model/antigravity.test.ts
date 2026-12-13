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
        head: 2,
        turns: [answered(1, "schedule it", { entry: 2, text: "scheduled" })],
        runs: [
          run("completed", { created_at: "2026-12-09T10:00:00Z" }),
          run("running", { id: contRunId, created_at: "2026-12-09T10:01:00Z" }),
        ],
        live: {
          run: contRunId,
          items: [{ id: "reply-2", kind: "text", offset: 0, text: "woke up" }],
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
  expect(done.effects.some((effect) => effect.kind === "call")).toBe(false);
});

test("an ACP agent shows sign-in, sign-out and limits without rename or switch items", () => {
  const catalog: ModelsView = {
    connected: true,
    default: {},
    listings: [],
    providers: [
      {
        id: "antigravity",
        name: "Antigravity",
        kind: "acp",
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
    { kind: "models", view: catalog },
    { kind: "open", dialog: "accounts" },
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

const KINDS: ModelsView = {
  connected: true,
  default: {},
  listings: [],
  problems: [
    { provider: "claude-code", message: "models.json gives a provider the ID of an agent." },
    { message: "models.json couldn't be read." },
  ],
  providers: [
    {
      id: "anthropic",
      name: "Anthropic",
      kind: "api",
      configured: true,
      sign_in: [{ method: "api_key", name: "API key" }],
      accounts: [{ id: "key", label: "Work key", method: "api_key", active: true }],
      models: [{ id: "opus", name: "Opus", context_window: 1, max_tokens: 1 }],
    },
    {
      id: "claude-code",
      name: "Claude Code",
      kind: "harness",
      configured: true,
      sign_in: [],
      accounts: [],
      models: [{ id: "sonnet", name: "Sonnet", context_window: 1, max_tokens: 1 }],
    },
    {
      id: "antigravity",
      name: "Antigravity",
      kind: "acp",
      configured: true,
      sign_in: [{ method: "oauth", name: "Google account" }],
      accounts: [{ id: "google", label: "Google account", method: "oauth", active: true }],
      models: [{ id: "gemini", name: "Gemini", context_window: 1, max_tokens: 1 }],
    },
    {
      id: "opencode-acp",
      name: "OpenCode",
      kind: "acp",
      configured: false,
      sign_in: [{ method: "oauth", name: "OpenCode account" }],
      accounts: [],
      models: [],
    },
  ],
};

test("a model's row says when a harness or an ACP agent answers with it", () => {
  const opened = play(
    fresh(),
    { kind: "models", view: KINDS },
    { kind: "open", dialog: "models" },
  ).state;
  const dialog = deriveScreen(opened).dialog;

  expect(dialog?.kind === "list" ? dialog.items.map((item) => item.detail) : []).toEqual([
    "Anthropic",
    "Claude Code · harness",
    "Antigravity · ACP agent",
  ]);
});

test("the provider list leaves out a harness, which signs in inside itself, and marks an ACP agent", () => {
  const opened = play(
    fresh(),
    { kind: "models", view: KINDS },
    { kind: "open", dialog: "accounts" },
  ).state;
  const dialog = deriveScreen(opened).dialog;

  expect(
    dialog?.kind === "list" ? dialog.items.map((item) => [item.label, item.detail]) : [],
  ).toEqual([
    ["Anthropic", "Work key (in use)"],
    ["Antigravity", "ACP agent · Google account (in use)"],
    ["OpenCode", "ACP agent · not signed in"],
  ]);
});

test("the model and provider lists say which providers the engine refused, and why", () => {
  for (const dialog of ["models", "accounts"] as const) {
    const opened = play(fresh(), { kind: "models", view: KINDS }, { kind: "open", dialog }).state;

    expect(deriveScreen(opened).dialog?.status).toBe(
      "claude-code: models.json gives a provider the ID of an agent.\nmodels.json couldn't be read.",
    );
  }

  const lost = play(
    fresh(),
    { kind: "models", view: { ...KINDS, connected: false } },
    { kind: "open", dialog: "models" },
  ).state;

  expect(deriveScreen(lost).dialog?.status).toBe(
    "No engine is connected; this is what the last one published.\nclaude-code: models.json gives a provider the ID of an agent.\nmodels.json couldn't be read.",
  );
});

test("a sign-in's choice waits for the user, and Enter sends the ID of the option chosen", () => {
  const choosing = play(
    fresh(),
    { kind: "login-started", id: "login_oc", provider: "opencode-acp" },
    {
      kind: "login-step",
      id: "login_oc",
      step: {
        type: "choose",
        message: "How do you want to sign in?",
        options: [
          { id: "account", label: "OpenCode account" },
          { id: "key", label: "API key" },
        ],
      },
    },
  );
  const dialog = deriveScreen(choosing.state).dialog;

  expect(choosing.effects.some((effect) => effect.kind === "call")).toBe(false);
  expect(dialog).toMatchObject({
    kind: "list",
    status: "How do you want to sign in?",
    items: [
      { id: "account", label: "OpenCode account" },
      { id: "key", label: "API key" },
    ],
  });

  const chosen = play(choosing.state, { kind: "move", by: 1 }, { kind: "accept" });

  expect(
    chosen.effects.flatMap((effect) =>
      effect.kind === "call" ? [[effect.method, effect.params]] : [],
    ),
  ).toEqual([["accounts.answer", { id: "login_oc", value: "key" }]]);
});
