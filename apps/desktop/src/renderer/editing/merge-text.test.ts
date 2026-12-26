import { expect, test } from "vitest";
import { readLineBreak } from "./line-breaks.ts";
import { mergeText } from "./merge-text.ts";
import { checkRandomly } from "./random-texts.ts";

test.each([
  ["both edit one line", "a\nb\nc\n", "mine\nb\nc\n", "theirs\nb\nC\n", "mine\nb\nC\n"],
  ["one deletes what the other keeps", "a\nb\nc\n", "a\nc\n", "a\nb\nc\nd\n", "a\nc\nd\n"],
  ["the same edit twice", "a\n", "a\nb\n", "a\nb\n", "a\nb\n"],
  ["no last line break", "a\nb", "a\nb!", "A\nb", "A\nb!"],
  [
    "Windows line breaks",
    "a\r\nb\r\nc\r\n",
    "A\r\nb\r\nc\r\n",
    "a\r\nb\r\nC\r\n",
    "A\r\nb\r\nC\r\n",
  ],
])("mine stays: %s", (_name, base, mine, theirs, merged) => {
  expect(mergeText(base, mine, theirs).mine).toBe(merged);
});

test.each([
  ["one went on in the line above", "one\n", "one more\ntwo\n", "one\ntwo\n", "one more\ntwo\n"],
  ["the other went on too", "one\n", "one more\ntwo\n", "one\ntwo\nthree\n", undefined],
  ["one went on in the new line", "a\nb\n", "a\nnew\nb\n", "a\nnewer\nb\n", undefined],
  ["edits beside each other", "a\nb\n", "A\nb\n", "a\nx\nb\n", "A\nx\nb\n"],
  ["a deletion beside an addition", "a\nb\n", "b\n", "a\nx\nb\n", "x\nb\n"],
])("both versions go together: %s", (_name, base, mine, theirs, merged) => {
  const found = mergeText(base, mine, theirs);

  expect(found.clashes).toBe(merged === undefined);
  if (merged !== undefined) expect([found.mine, found.both]).toEqual([merged, merged]);
});

test("lines changed in two ways stay in both versions, once each", () => {
  expect(mergeText("a\nb\nc\n", "a\nmine\nc\n", "a\ntheirs\nc\n")).toEqual({
    mine: "a\nmine\nc\n",
    both: "a\nmine\ntheirs\nc\n",
    clashes: true,
  });
  expect(mergeText("a", "mine", "theirs").both).toBe("mine\ntheirs");
  expect(mergeText("", "same\nmine\n", "same\ntheirs\n").both).toBe("same\nmine\ntheirs\n");
});

test.each([
  ["Call Monday", "Call the bank about the loan before Monday"],
  ["return value;", "if (done) return cached(value);"],
  ["return", "return value;"],
  ["}", "})}"],
])("%j is no start of %j: both stay, and it says so", (shorter, longer) => {
  for (const [mine, theirs] of [
    [shorter, longer],
    [longer, shorter],
  ] as const) {
    const base = "first\nlast\n";
    const merged = mergeText(base, `first\n${mine}\nlast\n`, `first\n${theirs}\nlast\n`);

    expect(merged).toEqual({
      mine: `first\n${mine}\nlast\n`,
      both: `first\n${mine}\n${theirs}\nlast\n`,
      clashes: true,
    });
  }
});

test.each([
  ["a line is deleted, and rewritten", "old\n", "", "new\n", "new\n"],
  ["lines are deleted, and one of them is rewritten", "old\nb\n", "", "new\nb\n", "new\nb\n"],
  ["lines are rewritten, and one of them is deleted", "a\nold\n", "new\n", "a\n", "new\na\n"],
  [
    "the same line is added above a rewritten line, and below it",
    "alpha\n",
    "note\nALPHA\n",
    "alpha\nnote\n",
    "note\nALPHA\nalpha\nnote\n",
  ],
])("both sides are told to clash, whichever is mine: %s", (_name, base, one, two, both) => {
  const around = (text: string): string => `first\n${text}last\n`;
  const merged = mergeText(around(base), around(one), around(two));

  expect(merged).toEqual({ mine: expect.any(String), both: around(both), clashes: true });
  expect(mergeText(around(base), around(two), around(one)).clashes).toBe(true);
});

test("a line added below stays a line of its own when the last line break goes", () => {
  const merged = { mine: "a\nb\nc", both: "a\nb\nc", clashes: false };

  expect(mergeText("a\nb\n", "a\nb", "a\nb\nc\n")).toEqual(merged);
  expect(mergeText("a\nb\n", "a\nb\nc\n", "a\nb")).toEqual(merged);
});

const splitLines = (text: string): readonly string[] => text.split(/\r\n|\r|\n/u);

function countLines(text: string): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();

  for (const line of splitLines(text)) counts.set(line, (counts.get(line) ?? 0) + 1);

  return counts;
}

function lost(base: string, side: string, merged: string): readonly string[] {
  const [before, after, now] = [countLines(base), countLines(side), countLines(merged)];

  return [...after].flatMap(([line, count]) =>
    line !== "" && (now.get(line) ?? 0) < count - (before.get(line) ?? 0) ? [line] : [],
  );
}

test("no line that either side added goes away without a clash, and both have every one", async () => {
  const words = ["return", "value", "if", "(done)", "}", "a", "b"] as const;

  await checkRandomly({ seed: 3, rounds: 5000 }, (random, note) => {
    const line = (): string =>
      Array.from({ length: random.below(4) }, () => random.pick(words)).join(" ");
    const lineBreak = random.pick(["\n", "\n", "\r\n", "\r"]);
    const lines = random.edited([], line, 4);
    const end = (): string => (random.below(3) === 0 ? "" : lineBreak);
    const last = end();
    const side = (): string =>
      random.edited(lines, line).join(lineBreak) + (random.below(3) === 0 ? end() : last);
    const [base, mine, theirs] = [lines.join(lineBreak) + last, side(), side()];

    note({ base, mine, theirs });
    const merged = mergeText(base, mine, theirs);

    note({ merged });
    const problems = [
      ...lost(base, mine, merged.both),
      ...lost(base, theirs, merged.both),
      ...lost(base, mine, merged.mine),
      ...(merged.clashes ? [] : lost(base, theirs, merged.mine)),
      ...(merged.clashes || merged.mine === merged.both ? [] : ["one text, when nothing clashes"]),
      ...(readLineBreak(merged.both) === "mixed" ? ["one line break"] : []),
    ];

    expect(problems).toEqual([]);
  });
});

interface Run {
  readonly after: number;
  readonly before: number;
  readonly lines: readonly string[];
}

const BASE = /^base /u;

function findRuns(base: readonly string[], side: readonly string[]): readonly Run[] {
  const runs: Run[] = [];
  let after = -1;
  let lines: string[] = [];

  for (const line of [...side, undefined]) {
    const at = line === undefined ? base.length : base.indexOf(line);

    if (line !== undefined && at < 0) {
      lines.push(line);
      continue;
    }
    if (lines.length > 0 || at > after + 1) runs.push({ after, before: at, lines });
    after = at;
    lines = [];
  }

  return runs;
}

function containsInOrder(lines: readonly string[], all: readonly string[]): boolean {
  let found = 0;

  for (const line of all) if (line === lines[found]) found += 1;

  return found === lines.length;
}

function samePlace(line: string, one: Run, two: Run): boolean {
  const above = one.lines.indexOf(line);
  const below = two.lines.indexOf(line);
  const start = one.after === two.after;
  const end = one.before === two.before;

  return (
    (start && end) ||
    (start && above === below) ||
    (end && one.lines.length - above === two.lines.length - below)
  );
}

test("a deletion counts as an edit, and so does the place of a line", async () => {
  await checkRandomly({ seed: 6, rounds: 5000 }, (random, note) => {
    const base = Array.from({ length: random.below(6) }, (_, at) => `base ${String(at)}`);
    const side = (own: string): readonly string[] => {
      let made = 0;
      let shared = false;
      const line = (): string => {
        if (!shared && random.below(3) === 0) {
          shared = true;

          return "shared";
        }
        made += 1;

        return `${own} ${String(made)}`;
      };

      return random.edited(base, line);
    };
    const [mine, theirs] = [side("mine"), side("theirs")];
    const merged = mergeText(base.join("\n"), mine.join("\n"), theirs.join("\n"));

    note({ base, mine, theirs, merged });
    const both = merged.both.split("\n").filter((line) => line !== "");

    for (const lines of [mine, theirs]) {
      expect(
        containsInOrder(
          lines.filter((line) => !BASE.test(line)),
          both,
        ),
      ).toBe(true);
    }
    const [ours, others] = [findRuns(base, mine), findRuns(base, theirs)];
    const pairs = ours.flatMap((one) => others.map((two) => [one, two] as const));
    const undone = pairs.some(
      ([one, two]) =>
        Math.max(one.after, two.after) + 1 < Math.min(one.before, two.before) &&
        (one.lines.length === 0) !== (two.lines.length === 0),
    );

    if (undone) expect(merged.clashes).toBe(true);
    if (!pairs.some(([one, two]) => one.after < two.before && two.after < one.before)) {
      expect(merged.clashes).toBe(false);
    }
    if (merged.clashes) return;

    expect(both.filter((line) => BASE.test(line))).toEqual(
      base.filter((line) => mine.includes(line) && theirs.includes(line)),
    );
    for (const [lines, other] of [
      [mine, theirs],
      [theirs, mine],
    ] as const) {
      expect(
        containsInOrder(
          lines.filter((line) => !BASE.test(line) || other.includes(line)),
          both,
        ),
      ).toBe(true);
    }
    const holds = (run: Run): boolean => run.lines.includes("shared");
    const [one, two] = [ours.find(holds), others.find(holds)];

    if (one !== undefined && two !== undefined) {
      const once = both.filter((line) => line === "shared").length === 1;

      expect(once).toBe(samePlace("shared", one, two));
    }
  });
});

test("what one side alone did, or both alike, is there as it is", async () => {
  await checkRandomly({ seed: 4, rounds: 1000 }, (random, note) => {
    const line = (): string => random.pick(["a", "b", "c d", ""]);
    const lines = random.edited([], line, 4);
    const base = lines.join("\n");
    const next = random.edited(lines, line).join("\n");
    const merged = { mine: next, both: next, clashes: false };

    note({ base, next });
    expect(mergeText(base, next, base)).toEqual(merged);
    expect(mergeText(base, base, next)).toEqual(merged);
    expect(mergeText(base, next, next)).toEqual(merged);
  });
});
