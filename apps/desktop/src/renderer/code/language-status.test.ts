import type { LanguageStatus } from "@nyte-ai/sdk/server";
import { describe, expect, test } from "vitest";
import { activeWork, nextStatusPoll, workDetail, workLabel } from "./language-status.ts";
import type { StatusPolling } from "./language-status.ts";

const tsc = (state: LanguageStatus["state"], progress?: LanguageStatus["progress"]) => ({
  name: "typescript",
  root: "/repo",
  state,
  ...(progress === undefined ? {} : { progress }),
});

const LOADING = { title: "Loading", message: "Project 'apps/desktop/tsconfig.json'" };

describe("language server work", () => {
  test("finds the work a server reports going on, and none once it is done", () => {
    expect(activeWork([tsc("ready", LOADING)])).toEqual({ name: "typescript", progress: LOADING });
    expect(activeWork([tsc("ready", { ...LOADING, done: true })])).toBeUndefined();
    expect(activeWork([tsc("ready")])).toBeUndefined();
  });

  test("says the work in a few words, and in full for the tooltip", () => {
    expect(workLabel(LOADING)).toBe("Loading…");
    expect(workLabel({ title: "Loading packages..." })).toBe("Loading packages…");
    expect(workLabel({ title: "Indexing", percentage: 39.6 })).toBe("Indexing 40%");
    expect(workLabel({ title: "" })).toBe("Working…");
    expect(workDetail(LOADING)).toBe("Loading: Project 'apps/desktop/tsconfig.json'");
    expect(workDetail({ title: "Indexing", percentage: 40 })).toBe("Indexing (40%)");
  });
});

describe("nextStatusPoll", () => {
  const walk = (answers: readonly (readonly LanguageStatus[])[]) => {
    let polling: StatusPolling = { polls: 0, quiet: 0 };
    const delays: (number | undefined)[] = [];

    for (const servers of answers) {
      const next = nextStatusPoll(servers, polling);

      delays.push(next?.delay);
      if (next === undefined) break;
      polling = next.polling;
    }

    return delays;
  };

  test("asks while the server starts and while it loads, then a few times more, then rarely", () => {
    const ready = [tsc("ready")];

    expect(
      walk([
        [tsc("starting")],
        [tsc("starting")],
        ready,
        [tsc("ready", LOADING)],
        [tsc("ready", LOADING)],
        [tsc("ready", { ...LOADING, done: true })],
        ready,
        ready,
        ready,
      ]),
    ).toEqual([150, 300, 300, 400, 400, 300, 600, 1000, 5000]);
  });

  test("starts over its quiet answers when work begins after the server is ready", () => {
    const ready = [tsc("ready")];

    expect(walk([ready, ready, [tsc("ready", LOADING)], ready, ready, ready, ready])).toEqual([
      300, 600, 400, 300, 600, 1000, 5000,
    ]);
  });

  test("asks rarely about a missing or a failed server, and sees it start", () => {
    expect(nextStatusPoll([], { polls: 0, quiet: 0 })).toBeUndefined();
    expect(walk([[tsc("missing")], [tsc("missing")], [tsc("starting")], [tsc("ready")]])).toEqual([
      5000, 5000, 150, 300,
    ]);
    expect(walk([[tsc("failed")]])).toEqual([5000]);
    expect(walk([[tsc("untrusted")], [tsc("starting")], [tsc("ready")]])).toEqual([1000, 150, 300]);
  });

  test("asks rarely after a bound, even while the work goes on", () => {
    expect(nextStatusPoll([tsc("ready", LOADING)], { polls: 150, quiet: 0 })?.delay).toBe(5000);
  });
});
