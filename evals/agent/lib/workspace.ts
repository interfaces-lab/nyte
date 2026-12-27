import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import type { Case } from "./case.ts";
import { cleanEnvironment } from "./claude.ts";
import { git, snapshot } from "./git.ts";

const REPOSITORY = path.resolve(import.meta.dirname, "../../..");
const HOOK_TIMEOUT_MS = 120_000;

/** The files an attempt works on, all below place, and the state its changes are measured from. */
export interface Workspace {
  readonly place: string;
  readonly root: string;
  readonly folder: string;
  readonly home: string;
  readonly path: string;
  readonly skills: string;
  readonly baseTree: string;
  readonly baseCommit: string;
}

/** What the agent changed since the workspace was made ready. */
export interface Changes {
  readonly diff: string;
  readonly changed: readonly string[];
  readonly commits: number;
}

/** Makes the workspace of a case below place, with the env's overlay and the case's setup.sh applied. */
export function prepareWorkspace(evalCase: Case, place: string, env: string): Workspace {
  const root = path.join(place, evalCase.project);
  const overlay = path.join(env, "overlay");
  const applyOverlay = (): void => {
    if (!evalCase.overlay || !existsSync(overlay)) return;
    cpSync(overlay, root, { recursive: true, filter: (file) => !file.endsWith(".gitkeep") });
  };
  switch (evalCase.workspace.kind) {
    case "fixture":
      cpSync(path.join(evalCase.dir, evalCase.workspace.dir), root, { recursive: true });
      git(place, ["init", "-q", "-b", "main", root]);
      break;
    case "repo":
      cloneRepository(root, evalCase.workspace.commit ?? "HEAD");
      break;
  }
  setIdentity(root);
  applyOverlay();
  git(root, ["add", "-A"]);
  if (evalCase.workspace.kind === "fixture") {
    git(root, ["commit", "-q", "--allow-empty", "--no-verify", "-m", "Initial commit"]);
  } else if (git(root, ["status", "--porcelain"]) !== "") {
    git(root, ["commit", "-q", "--no-verify", "-m", "agents: update the instructions"]);
  }

  const home = copyHome(evalCase, place);
  const bin = path.join(place, "bin");
  if (existsSync(path.join(evalCase.dir, "bin"))) {
    cpSync(path.join(evalCase.dir, "bin"), bin, { recursive: true });
  }
  const skills = path.join(place, "skills");
  cpSync(path.join(env, "skills"), skills, { recursive: true });
  const ready = {
    place,
    root,
    folder: path.join(root, evalCase.cwd ?? ""),
    home,
    skills,
    path: [
      ...(existsSync(bin) ? [bin] : []),
      ...(home === homedir() ? [] : toolFolders()),
      process.env["PATH"] ?? "",
    ].join(":"),
  };
  try {
    runHook(evalCase, "setup.sh", ready);
  } catch (error) {
    runHook(evalCase, "teardown.sh", ready);
    throw error;
  }
  return { ...ready, baseTree: snapshot(root), baseCommit: git(root, ["rev-parse", "HEAD"]) };
}

/** Runs the case's setup.sh or teardown.sh, when it has one, in the workspace. */
export function runHook(
  evalCase: Case,
  name: "setup.sh" | "teardown.sh",
  workspace: Pick<Workspace, "place" | "root" | "home" | "path">,
): void {
  const script = path.join(evalCase.dir, name);
  if (!existsSync(script)) return;
  execFileSync("/bin/sh", [script], {
    cwd: workspace.root,
    env: {
      ...cleanEnvironment(),
      EVAL_RUN: workspace.place,
      HOME: workspace.home,
      PATH: workspace.path,
    },
    stdio: ["ignore", "ignore", "inherit"],
    timeout: HOOK_TIMEOUT_MS,
  });
}

/** Compares the workspace with the state it was handed over in. */
export function readChanges(workspace: Workspace): Changes {
  const { root, baseTree, baseCommit } = workspace;
  const tree = snapshot(root);
  const names = git(root, ["diff", "--no-renames", "--name-only", "-z", baseTree, tree]);
  return {
    diff: git(root, ["diff", "--no-renames", baseTree, tree]),
    changed: names.split("\0").filter(Boolean),
    commits: Number(git(root, ["rev-list", "--count", `${baseCommit}..HEAD`])),
  };
}

function setIdentity(root: string): void {
  git(root, ["config", "user.name", "Nyte Dev"]);
  git(root, ["config", "user.email", "dev@example.com"]);
  git(root, ["config", "commit.gpgsign", "false"]);
}

function cloneRepository(root: string, commit: string): void {
  const sha = git(REPOSITORY, ["rev-parse", "--verify", `${commit}^{commit}`]);
  git(REPOSITORY, ["clone", "-q", "--shared", "--no-checkout", REPOSITORY, root]);
  git(root, ["checkout", "-q", "-B", "main", sha]);
  git(root, ["remote", "remove", "origin"]);
  writeFileSync(path.join(root, ".git/info/exclude"), "node_modules\n");
  linkModules("", root);
  for (const group of ["apps", "packages"]) {
    const folder = path.join(root, group);
    if (!existsSync(folder)) continue;
    for (const name of readdirSync(folder)) linkModules(`${group}/${name}`, root);
  }
}

function linkModules(folder: string, root: string): void {
  const from = path.join(REPOSITORY, folder, "node_modules");
  if (!existsSync(from) || !existsSync(path.join(root, folder))) return;
  const to = path.join(root, folder, "node_modules");
  mkdirSync(to);
  for (const name of readdirSync(from)) {
    if (!name.startsWith("@") || lstatSync(path.join(from, name)).isSymbolicLink()) {
      linkModule(path.join(from, name), path.join(to, name), root);
      continue;
    }
    mkdirSync(path.join(to, name));
    for (const scoped of readdirSync(path.join(from, name))) {
      linkModule(path.join(from, name, scoped), path.join(to, name, scoped), root);
    }
  }
}

function linkModule(from: string, to: string, root: string): void {
  if (!existsSync(from)) return;
  const inside = path.relative(REPOSITORY, realpathSync(from));
  symlinkSync(/^(?:apps|packages)\/[^/]+$/u.test(inside) ? path.join(root, inside) : from, to);
}

function toolFolders(): string[] {
  return execFileSync("mise", ["bin-paths"], { cwd: REPOSITORY, encoding: "utf8" })
    .split("\n")
    .filter(Boolean);
}

function copyHome(evalCase: Case, place: string): string {
  const from = path.join(evalCase.dir, "home");
  if (!existsSync(from)) return homedir();
  const to = path.join(place, "home");
  cpSync(from, to, { recursive: true });
  return to;
}
