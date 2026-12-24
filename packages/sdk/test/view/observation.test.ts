import type { ChatsObservation, ChatsObservedFinding } from "../../src/server/client.ts";
import { expect, test } from "vitest";
import { observationNotice } from "../../src/view/observation.ts";

function finding(
  path: string,
  scope: string,
  status: ChatsObservedFinding["status"],
): ChatsObservedFinding {
  return {
    path,
    line: 12,
    column: 4,
    message: "undefined:\n  greet",
    checkers: ["gopls"],
    scope,
    status,
  };
}

const base: ChatsObservation = {
  state: "findings",
  at: "2026-12-11T16:58:00.000Z",
  changed: 3,
  scopes: [{ path: "server/modules/code", compared: "start" }],
  findings: [
    finding("server/modules/code/check.go", "server/modules/code", "new"),
    finding("server/modules/code/code.go", "server/modules/code", "new"),
  ],
  counts: { new: 2, present: 0, unchanged: 0, fixed: 0 },
  answer: { state: "complete", checked: "41 files" },
};

test("new errors are counted in the scope they are in, with what was fixed", () => {
  expect(observationNotice(base)).toMatchObject({
    summary: "2 new errors in server/modules/code",
    checked: "3 files changed during this run. Checked server/modules/code: 41 files.",
    compared: undefined,
    unchecked: [],
    sent: false,
  });
  expect(observationNotice(base)?.findings[0]).toMatchObject({
    place: "server/modules/code/check.go:12",
    message: "undefined: greet",
  });
  expect(
    observationNotice({ ...base, counts: { ...base.counts, new: 1, fixed: 2 } })?.summary,
  ).toBe("1 new error in server/modules/code, 2 fixed");
});

test("an error with no earlier check to hold it against is present, not new", () => {
  const notice = observationNotice({
    ...base,
    changed: 1,
    scopes: [{ path: "packages/sdk", compared: "none" }],
    findings: [finding("packages/sdk/src/a.ts", "packages/sdk", "present")],
    counts: { new: 0, present: 1, unchanged: 0, fixed: 0 },
  });

  expect(notice?.summary).toBe(
    "1 error present after this run in packages/sdk; no earlier check to compare",
  );
  expect(notice?.checked).toBe("1 file changed during this run. Checked packages/sdk: 41 files.");
});

test("what is new since an earlier check, and not since the run started, says so", () => {
  const notice = observationNotice({
    ...base,
    scopes: [{ path: "server/modules/code", compared: "earlier" }],
  });

  expect(notice?.summary).toBe("2 new errors in server/modules/code since the last check");
  expect(notice?.compared).toBe(
    "The folder also changed outside this run, so new means since the last check.",
  );
});

test("a partial check says so in the summary and names what was left out", () => {
  const notice = observationNotice({
    ...base,
    scopes: [
      { path: ".", compared: "start" },
      { path: "packages/sdk", compared: "none" },
    ],
    findings: [
      finding("main.go", ".", "new"),
      finding("packages/sdk/src/a.ts", "packages/sdk", "present"),
    ],
    counts: { new: 1, present: 1, unchanged: 4, fixed: 0 },
    more: 3,
    answer: {
      state: "partial",
      checked: "9 files",
      unchecked: [
        { what: "oxlint", why: "declared in .nyte/code.json, not run: the folder is not trusted" },
      ],
      declared: ".nyte/code.json declares how gopls starts, not used: the folder is not trusted",
    },
  });

  expect(notice?.summary).toBe(
    "1 new error in this folder; 1 error present after this run in packages/sdk, no earlier check to compare; part not checked",
  );
  expect(notice?.unchecked).toEqual([
    "oxlint: declared in .nyte/code.json, not run: the folder is not trusted",
  ]);
  expect(notice?.more).toBe("3 more errors not listed");
  expect(notice?.declared).toBe(
    ".nyte/code.json declares how gopls starts, not used: the folder is not trusted",
  );
});

test("nothing is said of a run that left no new or present error", () => {
  expect(observationNotice(undefined)).toBeUndefined();
  expect(
    observationNotice({
      ...base,
      state: "clean",
      findings: [],
      counts: { new: 0, present: 0, unchanged: 0, fixed: 2 },
    }),
  ).toBeUndefined();
  expect(
    observationNotice({
      ...base,
      findings: [],
      counts: { new: 0, present: 0, unchanged: 3, fixed: 0 },
    }),
  ).toBeUndefined();
  expect(
    observationNotice({
      ...base,
      state: "unfinished",
      reason: "the check did not end within 1m0s",
      findings: [],
      counts: { new: 0, present: 0, unchanged: 0, fixed: 0 },
      answer: undefined,
    }),
  ).toBeUndefined();
});

test("an observation that was sent says so", () => {
  expect(observationNotice({ ...base, sent: "entry_1" })?.sent).toBe(true);
});
