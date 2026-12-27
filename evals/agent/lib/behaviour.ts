import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

/** How the tools act where an env may differ, as its behaviour.json says. */
export interface Behaviour {
  readonly await_job_ids: "error" | "redirect" | "accept";
  readonly parallel_calls: "all" | "reads";
  readonly edit_whole_file: "refuse" | "replace";
}

const VALUES: {
  readonly [Name in keyof Behaviour]: readonly [Behaviour[Name], ...Behaviour[Name][]];
} = {
  await_job_ids: ["error", "redirect", "accept"],
  parallel_calls: ["all", "reads"],
  edit_whole_file: ["refuse", "replace"],
};
const READS: ReadonlySet<string> = new Set([
  "Read",
  "list",
  "web_search",
  "web_fetch",
  "thread_list",
  "read_agent",
]);

/** Reads an env's behaviour.json; what it leaves out is as Nyte does it today. */
export function readBehaviour(env: string): Behaviour {
  const file = path.join(env, "behaviour.json");
  const given: Readonly<Record<string, unknown>> = existsSync(file)
    ? JSON.parse(readFileSync(file, "utf8"))
    : {};
  const unknown = Object.keys(given).filter((name) => !Object.hasOwn(VALUES, name));
  if (unknown.length > 0) throw new Error(`${file}: unknown toggle ${unknown.join(", ")}`);
  const choose = <Name extends keyof Behaviour>(name: Name): Behaviour[Name] => {
    const values = VALUES[name];
    const chosen = Object.hasOwn(given, name)
      ? values.find((value) => value === given[name])
      : values[0];
    if (chosen === undefined) throw new Error(`${file}: ${name} has to be ${values.join(", ")}`);
    return chosen;
  };
  return {
    await_job_ids: choose("await_job_ids"),
    parallel_calls: choose("parallel_calls"),
    edit_whole_file: choose("edit_whole_file"),
  };
}

/** Says whether calls of a tool run at once with the calls beside them that may too. */
export function runsAtOnce(tool: string, parallelCalls: Behaviour["parallel_calls"]): boolean {
  return parallelCalls === "all" || READS.has(tool);
}
