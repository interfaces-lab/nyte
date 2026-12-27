import { describe, expect, it } from "vitest";
import type { TerminalsTerminal } from "@nyte-ai/sdk/server";
import {
  pageAfter,
  pageOrder,
  primaryAction,
  terminalProgram,
  terminalTitle,
} from "../src/terminal/terminal-list.ts";
import type { TerminalStatus } from "../modules/nyte-terminal/src/terminal-connection.ts";

const terminal = (id: string, started_at: number, rest: Partial<TerminalsTerminal> = {}) => ({
  id: `term_${id}`,
  started_at,
  ...rest,
});

const live = (yours: boolean): TerminalStatus => ({
  phase: "live",
  size: { columns: 80, rows: 24, yours, owner: "Studio" },
});

describe("pageOrder", () => {
  it("keeps places when a terminal exits, and adds new ones last", () => {
    const known = pageOrder([], [terminal("b", 2), terminal("a", 1)], []);
    expect(known).toEqual(["term_a", "term_b"]);

    const next = pageOrder(
      known,
      [terminal("c", 3), terminal("b", 2), terminal("a", 9, { exit: { code: 1 } })],
      [],
    );
    expect(next).toEqual(["term_a", "term_b", "term_c"]);
  });

  it("shows a terminal that is starting before the list has it, once", () => {
    const known = pageOrder(["term_a"], [terminal("a", 1)], ["term_new"]);
    expect(known).toEqual(["term_a", "term_new"]);
    expect(pageOrder(known, [terminal("a", 1), terminal("new", 2)], [])).toBe(known);
  });
});

describe("pageAfter", () => {
  const known = ["term_a", "term_b", "term_c"] as const;

  it("turns to the terminal that takes a closed one's place, or the last", () => {
    expect(pageAfter("term_b", known, ["term_a", "term_c"])).toBe("term_c");
    expect(pageAfter("term_c", known, ["term_a", "term_b"])).toBe("term_b");
    expect(pageAfter("term_a", known, [])).toBeUndefined();
  });
});

describe("terminalTitle", () => {
  it("prefers the owner's name, then the command, then what the program says", () => {
    expect(terminalTitle({ title: "Deploy", command: "make" }, "zsh")).toBe("Deploy");
    expect(terminalTitle({ command: "pnpm check" }, "node")).toBe("pnpm check");
    expect(terminalTitle({ resume: ["claude", "--resume"] }, "✳ Fix the palette")).toBe(
      "Fix the palette",
    );
    expect(terminalTitle({ resume: ["/opt/bin/claude"] })).toBe("Claude Code");
    expect(terminalTitle({})).toBe("Shell");
  });
});

describe("terminalProgram", () => {
  it("names the agent or the command's first letter", () => {
    expect(terminalProgram({ resume: ["codex", "resume"] })).toEqual({
      kind: "agent",
      agent: "codex",
    });
    expect(terminalProgram({ command: "cd /tmp && pnpm test" })).toEqual({
      kind: "command",
      letter: "P",
    });
    expect(terminalProgram({})).toEqual({ kind: "shell" });
  });
});

describe("primaryAction", () => {
  it("asks before it takes the size from another device", () => {
    expect(primaryAction(terminal("a", 1), live(false))).toBe("take");
    expect(primaryAction(terminal("a", 1), live(true))).toBe("type");
  });

  it("only stops an agent's job, and never types in one", () => {
    const job = { command: "pnpm test" };
    expect(primaryAction(terminal("a", 1, job), live(true))).toBe("stop");
    expect(primaryAction(terminal("a", 1, { ...job, exit: { code: 0 } }), live(true))).toBe("none");
    expect(primaryAction(terminal("a", 1, { exit: { code: 0 } }), live(true))).toBe("rerun");
  });
});
