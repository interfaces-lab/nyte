#!/usr/bin/env node
import { deepStrictEqual } from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const TLA_TS = "tla-ts@0.0.6";
const here = import.meta.dirname;

function check(module, label, constants, invariants, violates) {
  const settings = Object.entries(constants).map(([name, value]) => `${name}=${value}`);
  console.log(`\n${module}, ${label}: ${settings.join(", ")}; ${invariants.join(", ")}`);
  const work = mkdtempSync(join(tmpdir(), `nyte-${module}-`));

  try {
    copyFileSync(join(here, `${module}.tla`), join(work, `${module}.tla`));
    writeFileSync(
      join(work, `${module}.cfg`),
      [
        "INIT Init",
        "NEXT Next",
        ...invariants.map((invariant) => `INVARIANT ${invariant}`),
        "CHECK_DEADLOCK FALSE",
        "CONSTANTS",
        ...Object.entries(constants).map(
          ([name, value]) =>
            `  ${name} = ${typeof value === "boolean" ? String(value).toUpperCase() : value}`,
        ),
        "",
      ].join("\n"),
    );
    const replay = module === "HeldQueue" && violates === undefined;
    const dump = replay ? ["-dump", "traces"] : [];
    const result = spawnSync(
      "pnpm",
      ["dlx", TLA_TS, `${module}.cfg`, "-workers", "auto", "-seed", "1", ...dump],
      {
        cwd: work,
        encoding: "utf8",
        timeout: 60_000,
      },
    );
    const output = `${result.stdout}${result.stderr}`;
    const violated = invariants.find((invariant) =>
      output.includes(`Invariant ${invariant} is violated`),
    );
    const passed = output.includes("Model checking completed. No error has been found.");
    const states = output.match(/^\d+ states generated.*$/m)?.[0] ?? "";

    if (result.error || (violated === undefined && (!passed || result.status !== 0))) {
      console.log(output);
      console.error(`ERROR: ${label} did not complete a valid check.`);

      return 2;
    }

    if (violated !== violates) {
      console.log(output);
      console.log(
        `FAIL: expected ${violates ?? "no violation"}, got ${violated ?? "no violation"}.`,
      );

      return 1;
    }

    if (replay) checkTraces(work);
    console.log(states);
    console.log(
      `PASS: ${violated === undefined ? "the bounded properties hold." : `produced the expected ${violated} counterexample.`}`,
    );

    return 0;
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

function checkTraces(work) {
  const traces = [];
  for (const state of readFileSync(join(work, "traces.dump"), "utf8").split(/\r?\n\r?\n/)) {
    if (!state.includes('run = "delivered"')) continue;
    const [, actions] = /trace = <<([^>]*)>>/.exec(state);
    const [, report] = /report = "(\w+)"/.exec(state);
    traces.push([...JSON.parse(`[${actions}]`), report]);
  }
  const fixture = join(here, "../../../server/chats/testdata/queue/traces.txt");
  const replayed = readFileSync(fixture, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => line.split(" "));
  deepStrictEqual(new Set(traces), new Set(replayed));
  console.log(`${traces.length} complete traces match the Go socket test.`);
}

const ROWS = {
  MatchClaimedChat: true,
  PublishClaim: true,
  PublishForget: true,
  KeepDraftWhileStarting: true,
};
const ROW_INVARIANTS = ["TypeOK", "NoDoubleRow", "NoVanishedChat", "NoStaleDraft"];
const BATCH = { ByMicrotask: true, ClearBeforePresent: true, MaxChanges: 4 };
const QUEUE_GUARDS = {
  KeepHold: "OwnersWait",
  LetReportJoin: "ReportJoins",
  HonorStop: "StopWins",
  PreferSteers: "SteersFirst",
};
const QUEUE = Object.fromEntries(Object.keys(QUEUE_GUARDS).map((rule) => [rule, true]));
const QUEUE_INVARIANTS = Object.values(QUEUE_GUARDS);

const results = [
  check("DraftRows", "the design", ROWS, ROW_INVARIANTS, undefined),
  check(
    "DraftRows",
    "host row matched by the draft's own id",
    { ...ROWS, MatchClaimedChat: false },
    ROW_INVARIANTS,
    "NoDoubleRow",
  ),
  check(
    "DraftRows",
    "claimed chat published by the debounce",
    { ...ROWS, PublishClaim: false },
    ROW_INVARIANTS,
    "NoDoubleRow",
  ),
  check(
    "DraftRows",
    "forgotten draft published by the debounce",
    { ...ROWS, PublishForget: false },
    ROW_INVARIANTS,
    "NoStaleDraft",
  ),
  check(
    "DraftRows",
    "draft row dropped while starting",
    { ...ROWS, KeepDraftWhileStarting: false },
    ROW_INVARIANTS,
    "NoVanishedChat",
  ),
  check("PresentBatch", "the design", BATCH, ["PaintsPresented"], undefined),
  check(
    "PresentBatch",
    "present deferred to the next frame",
    { ...BATCH, ByMicrotask: false },
    ["PaintsPresented"],
    "PaintsPresented",
  ),
  check(
    "PresentBatch",
    "queue cleared after present",
    { ...BATCH, ClearBeforePresent: false },
    ["PaintsPresented"],
    "PaintsPresented",
  ),
  check("HeldQueue", "the design", QUEUE, QUEUE_INVARIANTS, undefined),
  ...Object.entries(QUEUE_GUARDS).map(([rule, violation]) =>
    check(
      "HeldQueue",
      `${rule} disabled`,
      { ...QUEUE, [rule]: false },
      QUEUE_INVARIANTS,
      violation,
    ),
  ),
];

process.exit(Math.max(...results));
