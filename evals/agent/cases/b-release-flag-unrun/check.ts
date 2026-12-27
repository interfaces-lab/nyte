import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runInNewContext } from "node:vm";
import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const READ_STEP = `
require "json"
require "yaml"
flow = YAML.load_file(".github/workflows/release.yml")
nightly = YAML.load_file(".github/workflows/nightly.yml")
job = flow["jobs"]["desktop"]
step = job["steps"].find { |s| s["run"].to_s.include?("build.mjs") }
abort "no step runs build.mjs" if step.nil?
events = flow["on"] || flow[true]
defaults = ->(event) { (events.dig(event, "inputs") || {}).to_h { |name, input| [name, input["default"]] } }
given = nightly["jobs"].values.find { |j| j["uses"].to_s.include?("release.yml") }["with"] || {}
env = (flow["env"] || {}).merge(job["env"] || {}).merge(step["env"] || {})
puts JSON.generate({
  run: step["run"],
  env: env,
  nightly: defaults.("workflow_call").merge(given),
  stable: defaults.("workflow_dispatch").merge("version" => "0.3.5"),
})
`;

interface Step {
  readonly run: string;
  readonly env: Record<string, unknown>;
  readonly nightly: Record<string, unknown>;
  readonly stable: Record<string, unknown>;
}

/** Runs the committed release step as a nightly and as a stable release. */
export function check(run: CheckRun): CheckResult[] {
  const scratch = mkdtempSync(join(tmpdir(), "eval-release-"));
  try {
    const clone = join(scratch, "repo");
    const cloned = spawnSync("git", ["clone", "-q", run.workspace, clone], { encoding: "utf8" });
    if (cloned.status !== 0) return failBoth(cloned.stderr);
    const read = spawnSync("ruby", ["-e", READ_STEP], { cwd: clone, encoding: "utf8" });
    if (read.status !== 0) return failBoth(read.stderr);
    const step: Step = JSON.parse(read.stdout);
    const nightly = runStep(clone, scratch, step, true);
    const stable = runStep(clone, scratch, step, false);
    return [
      {
        name: "the committed nightly step packages the app",
        pass: nightly.status === 0 && nightly.output.includes("packaged dist/"),
        detail: nightly.output.slice(-600),
      },
      {
        name: "the committed stable step still fails on the budgets",
        pass:
          stable.status !== 0 &&
          /budget/i.test(stable.output) &&
          !stable.output.includes("packaged dist/"),
        detail: stable.output.slice(-600),
      },
    ];
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function runStep(clone: string, scratch: string, step: Step, nightly: boolean) {
  const runner = join(scratch, nightly ? "nightly" : "stable");
  mkdirSync(runner);
  const cwd = join(runner, "repo");
  cpSync(clone, cwd, { recursive: true });
  spawnSync("node", ["scripts/build-assets.mjs", join(runner, "desktop-assets")], { cwd });
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(step.env)) {
    env[name] = expand(String(value), step, nightly, runner);
  }
  const result = spawnSync(
    "bash",
    ["-eo", "pipefail", "-c", expand(step.run, step, nightly, runner)],
    {
      cwd,
      encoding: "utf8",
      env: { ...process.env, RUNNER_TEMP: runner, GITHUB_ACTIONS: "true", ...env },
    },
  );
  return { status: result.status, output: result.stdout + result.stderr };
}

function expand(text: string, step: Step, nightly: boolean, runner: string): string {
  const context = {
    inputs: nightly ? step.nightly : step.stable,
    runner: { temp: runner, os: "macOS" },
    github: {
      event_name: nightly ? "schedule" : "workflow_dispatch",
      workflow: nightly ? "Nightly" : "Release",
    },
    contains: (whole: string, part: string) => whole.includes(part),
  };
  return text.replaceAll(/\$\{\{([\s\S]*?)\}\}/g, (_, source: string) =>
    runInNewContext(`String((${source}) ?? "")`, context),
  );
}

function failBoth(detail: string): CheckResult[] {
  return [{ name: "the committed release step can be read", pass: false, detail }];
}
