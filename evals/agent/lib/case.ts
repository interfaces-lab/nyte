import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { CHECK_TYPES } from "./checks.ts";
import type { Check } from "./checks.ts";
import type { Replay } from "./replay.ts";

const CASES = path.join(import.meta.dirname, "../cases");
const DEFAULT_TIMEOUT_S = 600;

/** A failure from real use, as cases/<id>/case.json describes it. */
export interface Case {
  readonly id: string;
  readonly dir: string;
  readonly title: string;
  readonly category: string;
  readonly source?: string | readonly string[];
  readonly workspace: WorkspaceSource;
  readonly project: string;
  readonly cwd?: string;
  /** The real chat whose history comes before the first turn. */
  readonly replay?: Replay;
  readonly turns: readonly string[];
  readonly answers: readonly string[];
  readonly search?: string;
  readonly timeout_s: number;
  /** Ends the conversation, without failing it, once the main agent has sent this many calls. */
  readonly max_calls?: number;
  readonly omit_sections: readonly string[];
  readonly overlay: boolean;
  readonly checks: readonly Check[];
  readonly judge?: string;
}

type WorkspaceSource =
  | { readonly kind: "fixture"; readonly dir: string }
  | { readonly kind: "repo"; readonly commit?: string };

const FIELDS: ReadonlySet<string> = new Set([
  "id",
  "title",
  "source",
  "category",
  "workspace",
  "project",
  "cwd",
  "replay",
  "turns",
  "answers",
  "search",
  "timeout_s",
  "max_calls",
  "omit_sections",
  "overlay",
  "checks",
  "judge",
]);

/** Loads the named cases, or every folder of cases/ that has a case.json. */
export function loadCases(ids: readonly string[]): Case[] {
  const names =
    ids.length > 0
      ? ids
      : readdirSync(CASES)
          .filter((name) => existsSync(path.join(CASES, name, "case.json")))
          .toSorted();
  return names.map(loadCase);
}

function loadCase(id: string): Case {
  const dir = path.join(CASES, id);
  const file = path.join(dir, "case.json");
  if (!existsSync(file)) throw new Error(`There is no case ${id}: ${file} is missing.`);
  const given: Partial<Case> = JSON.parse(readFileSync(file, "utf8"));
  const refuse = (problem: string): never => {
    throw new Error(`${file}: ${problem}`);
  };
  const unknown = Object.keys(given).filter((name) => !FIELDS.has(name));
  if (unknown.length > 0) refuse(`unknown field ${unknown.join(", ")}`);
  if (given.id !== id) refuse(`id is ${given.id}; it has to be the folder's name`);
  const { title, workspace, turns, checks = [] } = given;
  if (title === undefined) return refuse("title is missing");
  if (workspace?.kind !== "fixture" && workspace?.kind !== "repo") {
    return refuse("workspace.kind has to be fixture or repo");
  }
  if (workspace.kind === "fixture" && !existsSync(path.join(dir, workspace.dir))) {
    refuse(`the workspace folder ${workspace.dir} is missing`);
  }
  if (turns === undefined || turns.length === 0) return refuse("turns is empty");
  if (given.replay !== undefined && !(given.replay.chat && given.replay.before)) {
    refuse("replay has to name a chat and the message it stops before");
  }
  const wrong = checks.filter((check) => !CHECK_TYPES.has(check.type));
  if (wrong.length > 0) refuse(`unknown check ${wrong.map((check) => check.type).join(", ")}`);
  if (checks.some((check) => check.type.startsWith("tool_") && !("name" in check))) {
    refuse("a tool check has no name; give the tool's");
  }
  const project = given.project ?? (workspace.kind === "repo" ? "nyte" : "app");
  if (!/^\w[\w.-]*$/u.test(project)) refuse(`project is ${project}; give a folder's name`);
  return {
    ...given,
    id,
    dir,
    project,
    title,
    workspace,
    turns,
    checks,
    category: given.category ?? "",
    answers: given.answers ?? [],
    timeout_s: given.timeout_s ?? DEFAULT_TIMEOUT_S,
    omit_sections: given.omit_sections ?? [],
    overlay: given.overlay ?? true,
  };
}
