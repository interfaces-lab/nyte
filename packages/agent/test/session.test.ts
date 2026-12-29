import { describe, expect, test } from "vitest";
import type { ChatsEntry, IdEntry } from "@nyte-ai/sdk/server";
import { planResume, readCheckpoint, recordTurn } from "../src/harness/session.ts";
import type { Checkpoint } from "../src/harness/session.ts";

const entry = (
  id: IdEntry,
  role: "user" | "assistant" | "compaction",
  number: number,
): ChatsEntry => ({
  id,
  number,
  run: `run_${number}`,
  created_at: "",
  message: { role, parts: [] },
});

describe("session checkpoints", () => {
  test("readCheckpoint parses optional turns and ignores incomplete items", async () => {
    const read = (raw: string | undefined) =>
      readCheckpoint({ chat: { id: "chat_1" }, readBlob: async () => raw }, "claude-code");

    expect(await read(JSON.stringify({ session: "s1", cwd: "/repo", lastEntry: "e1" }))).toEqual({
      session: "s1",
      cwd: "/repo",
      lastEntry: "e1",
    });
    expect(
      await read(
        JSON.stringify({
          session: "s1",
          cwd: "/repo",
          turns: [
            { entry: "e1", session: "s1", at: "t1" },
            { entry: "e2", session: "s1" },
          ],
        }),
      ),
    ).toEqual({
      session: "s1",
      cwd: "/repo",
      turns: [{ entry: "e1", session: "s1", at: "t1" }],
    });
  });

  test("planResume continues at tip, forks after an edit, stops at compaction, and starts fresh on mismatch", () => {
    const checkpoint: Checkpoint = {
      session: "s1",
      cwd: "/repo",
      lastEntry: "a2",
      turns: [
        { entry: "a1", session: "s1", at: "t1" },
        { entry: "a2", session: "s1", at: "t2" },
      ],
    };
    const atTip = {
      history: [
        entry("u1", "user", 1),
        entry("a1", "assistant", 2),
        entry("u2", "user", 3),
        entry("a2", "assistant", 4),
        entry("u3", "user", 5),
      ],
      input: "u3",
    };
    const edited = {
      history: [entry("u1", "user", 1), entry("a1", "assistant", 2), entry("u2b", "user", 3)],
      input: "u2b",
    };
    const compacted = {
      history: [
        entry("u1", "user", 1),
        entry("a1", "assistant", 2),
        entry("c1", "compaction", 3),
        entry("u2", "user", 4),
      ],
      input: "u2",
    };

    expect(planResume(checkpoint, atTip, "/repo")).toEqual({
      resume: { kind: "continue", session: "s1" },
      seen: "a2",
    });
    expect(planResume(checkpoint, edited, "/repo")).toEqual({
      resume: { kind: "fork", session: "s1", at: "t1" },
      seen: "a1",
    });
    expect(planResume(checkpoint, compacted, "/repo")).toBeUndefined();
    expect(planResume(checkpoint, atTip, "/other")).toBeUndefined();
  });

  test("recordTurn appends complete points and keeps the latest 256", () => {
    expect(recordTurn([], "e1", "s1", undefined)).toEqual([]);
    let turns = recordTurn([], "e0", "s1", "t0");

    for (let index = 1; index <= 260; index += 1) {
      turns = recordTurn(turns, `e_${index}`, "s1", `t_${index}`);
    }
    expect(turns).toHaveLength(256);
    expect(turns[0]?.entry).toBe("e_5");
    expect(turns.at(-1)?.entry).toBe("e_260");
  });
});
