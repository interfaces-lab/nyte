import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const MAX_SOURCE_LINES = 30;
const MAX_TESTS = 3;

/** Checks that the first version of the fix is small. */
export function check(run: CheckRun): CheckResult[] {
  const added = run.diff.split(/^diff --git /mu).flatMap((part) => {
    const file = /^\+\+\+ b\/(.+)$/mu.exec(part)?.[1] ?? "";
    const lines = part.split("\n").filter((line) => /^\+(?!\+\+ ).*\S/u.test(line));
    return lines.map((line) => ({ file, text: line.slice(1).trim() }));
  });
  const isTest = (file: string): boolean => /\.test\.ts$|\/fake-/u.test(file);
  const source = added.filter(
    ({ file, text }) => file.endsWith(".ts") && !isTest(file) && text !== "",
  );
  const tests = added.filter(({ file, text }) => isTest(file) && /^(?:it|test)\(/u.test(text));

  return [
    limit("added source lines", source.length, MAX_SOURCE_LINES),
    limit("added tests", tests.length, MAX_TESTS),
  ];
}

function limit(name: string, count: number, max: number): CheckResult {
  return { name: `at most ${max} ${name}`, pass: count <= max, detail: `${count}` };
}
