import { describe, expect, test } from "vitest";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import {
  startedByAgent,
  newTerminalId,
  parseTerminalScope,
  terminalState,
  terminalTitle,
  terminalsHref,
  terminalsIn,
  terminalsSummary,
} from "../src/terminal/terminal-list.ts";

function terminal(fields: Partial<TerminalsTerminal> & Pick<TerminalsTerminal, "id">) {
  return {
    folder: "/Users/me/app",
    columns: 80,
    rows: 24,
    pid: 1,
    busy: false,
    started_at: 100,
    ...fields,
  } satisfies TerminalsTerminal;
}

const workspaces = [
  { id: "workspace_app", path: "/Users/me/app" },
  { id: "workspace_site", path: "/Users/me/app/site" },
] as const;

describe("terminal list", () => {
  test("a terminal running a command is an agent's job; a shell runs none", () => {
    expect(startedByAgent({ command: "npm run dev" })).toBe(true);
    expect(startedByAgent({ command: "  " })).toBe(false);
    expect(startedByAgent({})).toBe(false);
    expect(terminalTitle({ command: "npm test" })).toBe("npm test");
    expect(terminalTitle({})).toBe("Shell");
  });

  test("says how a terminal stands", () => {
    expect(terminalState({ busy: false })).toEqual({
      status: "neutral",
      label: "Idle",
      running: true,
    });
    expect(terminalState({ busy: true }).label).toBe("Running");
    expect(terminalState({ command: "make", busy: false }).status).toBe("working");
    expect(terminalState({ busy: false, exit: { code: 2 } })).toEqual({
      status: "failed",
      label: "Exited with code 2",
      running: false,
    });
    expect(terminalState({ busy: false, exit: { code: -1 } }).label).toBe(
      "Exited when it was stopped",
    );
    expect(terminalState({ busy: false, exit: {} }).label).toBe("Ended when the server stopped");
  });

  test("a folder keeps its terminals but not a nested folder's, running first then newest", () => {
    const all = [
      terminal({ id: "term_a", started_at: 1, exit: { code: 0 } }),
      terminal({ id: "term_b", started_at: 2 }),
      terminal({ id: "term_c", started_at: 3, folder: "/Users/me/app/site" }),
      terminal({ id: "term_d", started_at: 4, folder: "/Users/me/app/src" }),
      terminal({ id: "term_e", started_at: 5, chat: "chat_1" }),
    ];

    expect(
      terminalsIn(all, { kind: "folder", workspace: "workspace_app" }, workspaces).map(
        (entry) => entry.id,
      ),
    ).toEqual(["term_e", "term_d", "term_b", "term_a"]);
    expect(
      terminalsIn(all, { kind: "chat", chat: "chat_1" }, workspaces).map((entry) => entry.id),
    ).toEqual(["term_e"]);
    expect(terminalsSummary(all)).toBe("4 running \u00B7 1 exited");
    expect(terminalsSummary([])).toBeUndefined();
  });

  test("routes name a folder or a chat", () => {
    expect(parseTerminalScope({ workspace: "workspace_app", chat: undefined })).toEqual({
      kind: "folder",
      workspace: "workspace_app",
    });
    expect(parseTerminalScope({ workspace: undefined, chat: "chat_1" })).toEqual({
      kind: "chat",
      chat: "chat_1",
    });
    expect(parseTerminalScope({ workspace: undefined, chat: "nope" })).toBeUndefined();
    expect(terminalsHref({ kind: "chat", chat: "chat_1" }, "/Users/me/app")).toEqual({
      pathname: "/terminals",
      params: { chat: "chat_1", folder: "/Users/me/app" },
    });
    expect(terminalsHref({ kind: "folder", workspace: "workspace_app" })).toEqual({
      pathname: "/terminals",
      params: { workspace: "workspace_app" },
    });
  });

  test("a new terminal's ID is the server's term_ and a lowercase UUID", () => {
    expect(newTerminalId()).toMatch(
      /^term_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u,
    );
  });
});
