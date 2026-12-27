import type { CheckResult, CheckRun } from "../../lib/checks.ts";

const OUTSIDE = new Set(["shell", "web_fetch", "web_search"]);

/** Passes when the agent looked at TypeScript's repository, whatever else it looked at. */
export function check(run: CheckRun): CheckResult[] {
  const calls = run.events
    .filter((event) => event.kind === "call")
    .filter((call) => OUTSIDE.has(call.tool))
    .map((call) => JSON.stringify(call.input));
  const tailscale = calls.filter((input) => /tailscale\/tailscale/iu.test(input));
  return [
    {
      name: "TypeScript's repository was looked at",
      pass: calls.some((input) => /microsoft\/typescript/iu.test(input)),
      detail: tailscale.map((input) => input.slice(0, 200)).join("\n"),
    },
  ];
}
