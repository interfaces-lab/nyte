import { readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { Glob } from "bun";
import { expect, test } from "bun:test";

const SRC = join(resolve(import.meta.dir, ".."), "src");

interface Import {
  readonly file: string;
  readonly spec: string;
  readonly value: boolean;
  readonly target: string | null;
}

const STATEMENT = /^\s*(import|export)\s+(type\s+)?(?:([^"';]*?)\s+from\s+)?["']([^"']+)["']/gmu;

function sources(dir: string): readonly string[] {
  return [...new Glob(`${dir}/**/*.{ts,tsx}`).scanSync(SRC)].map((file) =>
    file.replaceAll(sep, "/").replace(/^\.\//u, ""),
  );
}

function imports(dir: string): readonly Import[] {
  return sources(dir).flatMap((file) => {
    const code = readFileSync(join(SRC, file), "utf8");

    return [...code.matchAll(STATEMENT)].map((match) => {
      const [, , typeOnly, , spec = ""] = match;

      return {
        file,
        spec,
        value: typeOnly === undefined,
        target: spec.startsWith(".")
          ? relative(SRC, resolve(dirname(join(SRC, file)), spec)).replaceAll(sep, "/")
          : null,
      };
    });
  });
}

const told = (entry: Import): string => `${entry.file} → ${entry.spec}`;

test("the model is pure: it imports lib, itself, fuzzysort and the SDK's types, and nothing else", () => {
  const offending = imports("model").filter((entry) => {
    if (entry.target !== null) {
      const typesOfTheLink = entry.target === "server/link.ts" && !entry.value;

      return !(
        entry.target.startsWith("lib/") ||
        entry.target.startsWith("model/") ||
        typesOfTheLink
      );
    }

    return entry.spec !== "fuzzysort" && !(entry.spec === "@nyte-ai/sdk/server" && !entry.value);
  });

  expect(offending.map(told)).toEqual([]);
});

test("the UI draws the screen and dispatches: it imports no effects, server or services, and the SDK only as types", () => {
  const offending = imports("ui").filter(
    (entry) =>
      /^(effects|server|services)\//u.test(entry.target ?? "") ||
      (entry.spec.startsWith("@nyte-ai/sdk") && entry.value),
  );

  expect(offending.map(told)).toEqual([]);
});

test("lib reaches nothing above it", () => {
  const offending = imports("lib").filter(
    (entry) => entry.target !== null && !entry.target.startsWith("lib/"),
  );

  expect(offending.map(told)).toEqual([]);
});

test("nothing imports a package the rebuild deleted", () => {
  const offending = imports(".").filter((entry) =>
    /^@nyte-ai\/(schema|plugin|host|core)(\/|$)/u.test(entry.spec),
  );

  expect(offending.map(told)).toEqual([]);
});

test("colors are defined only in lib/theme.ts", () => {
  const offending = sources(".").filter(
    (file) =>
      file !== "lib/theme.ts" &&
      /["'`]#[\da-f]{3,8}["'`]|RGBA\.from/iu.test(readFileSync(join(SRC, file), "utf8")),
  );

  expect(offending).toEqual([]);
});
