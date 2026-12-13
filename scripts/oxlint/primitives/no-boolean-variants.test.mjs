import { execFile } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import assert from "node:assert/strict";
import { after, before, test } from "node:test";

const run = promisify(execFile);

const here = import.meta.dirname;

const repoRoot = join(here, "../../..");

const directory = mkdtempSync(join(tmpdir(), "nyte-no-boolean-variants-"));

const kit = join(directory, "packages/ui/src");

const app = join(directory, "apps/desktop/src/renderer");

const sources = {
  [join(kit, "reported.tsx")]: `import type { ComponentProps } from "react";

export type KbdProps = Omit<ComponentProps<"kbd">, "children"> & {
  readonly keys: readonly string[];
  readonly plain?: boolean;
  readonly keycap?: boolean;
};

interface ButtonProps {
  isPrimary?: boolean;
  large: boolean;
  destructive?: boolean | undefined;
}

export function Avatar({ outline }: { readonly outline?: boolean }) {
  return <span data-outline={outline} />;
}

export const Chip = ({ compact }: { readonly compact?: boolean }) => <span data-compact={compact} />;
`,
  [join(kit, "quiet.tsx")]: `export interface RowProps {
  readonly disabled?: boolean;
  readonly loading?: boolean;
  readonly open?: boolean;
  readonly checked?: boolean;
  readonly pressed?: boolean;
  readonly selected?: boolean;
  readonly held?: boolean;
  readonly inverted?: boolean;
  readonly iconOnly?: boolean;
  readonly pill?: boolean;
  readonly variant?: "outline" | "plain";
  readonly size?: "sm" | "lg";
  readonly plainText?: string;
}

interface Density {
  compact: boolean;
}

type ButtonStyleOptions = { readonly outline?: boolean };

export function Table({ density }: { density: Density }) {
  return <table data-compact={density.compact} />;
}

function layout(options: { large: boolean }) {
  return options.large;
}
`,
  [join(app, "outside.tsx")]: `export interface PanelProps {
  readonly compact?: boolean;
}
`,
};

let violations = [];

const reported = (file) =>
  violations
    .filter((entry) => entry.file.endsWith(file))
    .map((entry) => entry.message)
    .toSorted((left, right) => left.localeCompare(right));

before(async () => {
  mkdirSync(kit, { recursive: true });
  mkdirSync(app, { recursive: true });
  for (const [path, source] of Object.entries(sources)) writeFileSync(path, source);

  const config = join(directory, "oxlintrc.json");
  writeFileSync(
    config,
    JSON.stringify({
      categories: { correctness: "off" },
      plugins: [],
      jsPlugins: [join(here, "index.js")],
      rules: { "nyte-primitives/no-boolean-variants": "error" },
    }),
  );

  const result = await run("node", [
    join(repoRoot, "node_modules/oxlint/bin/oxlint"),
    "--config",
    config,
    "--format",
    "json",
    ...Object.keys(sources),
  ]).catch((error) => ({
    stdout:
      typeof error === "object" &&
      error !== null &&
      "stdout" in error &&
      typeof error.stdout === "string"
        ? error.stdout
        : "",
  }));

  if (!result.stdout.startsWith("{")) throw new Error(`oxlint did not report: ${result.stdout}`);

  violations = (JSON.parse(result.stdout).diagnostics ?? [])
    .filter((diagnostic) => diagnostic.code === "nyte-primitives(no-boolean-variants)")
    .map((diagnostic) => ({ file: diagnostic.filename, message: diagnostic.message }));
});

after(() => {
  rmSync(directory, { recursive: true, force: true });
});

await test("reports a look, size or tone boolean on a kit component's props", () => {
  assert.deepEqual(reported("reported.tsx"), [
    '`compact` is a size; make it a value of `size` ("compact") on Chip, so two sizes can\'t be on at once.',
    '`destructive` is a tone; make it a value of `tone` ("destructive") on Button, so two tones can\'t be on at once.',
    '`isPrimary` is a look; make it a value of `variant` ("primary") on Button, so two looks can\'t be on at once.',
    '`keycap` is a look; make it a value of `variant` ("keycap") on Kbd, so two looks can\'t be on at once.',
    '`large` is a size; make it a value of `size` ("lg") on Button, so two sizes can\'t be on at once.',
    '`outline` is a look; make it a value of `variant` ("outline") on Avatar, so two looks can\'t be on at once.',
    '`plain` is a look; make it a value of `variant` ("plain") on Kbd, so two looks can\'t be on at once.',
  ]);
});

await test("stays quiet for state booleans, non-props types and existing variant props", () => {
  assert.deepEqual(reported("quiet.tsx"), []);
});

await test("stays quiet outside the kit source", () => {
  assert.deepEqual(reported("outside.tsx"), []);
});
