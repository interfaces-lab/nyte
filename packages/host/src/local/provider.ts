import { constants, realpathSync } from "node:fs";
import { access, readdir, realpath, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join, relative, sep } from "node:path";
import { asId, SdkError } from "@nyte-ai/schema";
import type { WorkspaceTarget } from "@nyte-ai/schema";
import type { EnvironmentProvider, ExecutionEnv, SnapshotsApi } from "@nyte-ai/core";
import { sha256 } from "../hash.ts";
import { pluginFilesIn } from "../plugins/loader.ts";
import { confinedReader } from "./files/confined.ts";
import { localFiles } from "./files/files.ts";
import { ripgrepFinder } from "./files/ripgrep.ts";
import { localGit } from "./git/git.ts";
import { localGitHub } from "./git/github.ts";
import { languageInstaller } from "./language/install.ts";
import { localLanguage } from "./language/manager.ts";
import { folderIdentity } from "./identity.ts";
import { localExec } from "./process/jobs.ts";
import type { PtyModule } from "./process/jobs.ts";
import { localSnapshots } from "./snapshots/snapshots.ts";
import { localWorktrees } from "./git/worktrees.ts";
import { localDiskCleanup } from "./storage/storage.ts";

const ROOT_SOURCES = [".nyte/SYSTEM.md", ".nyte/APPEND_SYSTEM.md", ".nyte/mcp.json"];

export function localProvider(options?: {
  readonly home?: string;
  readonly git?: string;
  readonly gh?: string;
  readonly ripgrep?: string;
  readonly formatter?: string;
  /** Language servers pinned by name, such as `{ gopls: "/opt/go/bin/gopls" }`; the rest are found in the project or on PATH, and otherwise downloaded into the home's `.nyte/language-servers`. */
  readonly languageServers?: Readonly<Record<string, string>>;
  /** The login shell a pty job without a command runs, read at each start; null or absent is `$SHELL`. */
  readonly shell?: () => string | null;
  readonly pty?: PtyModule;
}): EnvironmentProvider {
  const home = options?.home ?? homedir();
  const store = join(home, ".nyte", "snapshots");
  const shared = new Map<string, SnapshotsApi>();
  let state: string | undefined;
  const github = localGitHub({ gh: options?.gh, git: options?.git });
  const installer = languageInstaller(join(home, ".nyte", "language-servers"));
  const ripgrep = ripgrepFinder({ pinned: options?.ripgrep, installer, cwd: home });

  return {
    kind: "local",
    async inspect(target) {
      const path = readTargetPath(target);

      if (path === null)
        return {
          identity: asId<"environment-identity">(sha256(JSON.stringify(target))),
          availability: { kind: "unavailable", reason: "unsupported" },
          projectSources: [],
        };

      const identity = await folderIdentity(path);

      if (!(await readableDirectory(path)))
        return {
          identity,
          availability: { kind: "unavailable", reason: "unreachable" },
          projectSources: [],
        };

      return {
        identity,
        availability: { kind: "available" },
        projectSources: await projectSources(path),
      };
    },
    async attach(target, trusted) {
      const path = readTargetPath(target);

      if (path === null) throw new SdkError("unavailable", "A local workspace needs a path.");
      const real = await realpath(path).catch(() => null);

      if (real === null || !(await readableDirectory(real)))
        throw new SdkError("unavailable", `${path} is not a readable directory.`);
      const detached = new AbortController();

      const confined = await confinedReader(real);
      const files = localFiles(real, {
        ripgrep,
        formatter: options?.formatter,
        trusted,
        signal: detached.signal,
      });
      const env: ExecutionEnv = {
        identity: await folderIdentity(real),
        cwd: real,
        files: { ...files, ...(confined === undefined ? {} : { readConfined: confined }) },
        exec: localExec(real, {
          shell: options?.shell,
          signal: detached.signal,
          pty: options?.pty,
        }),
        close: async () => detached.abort(),
      };

      return env;
    },
    git: (env) => localGit(env, { git: options?.git }),
    github,
    language: (env, trusted) =>
      localLanguage(env, { trusted, servers: options?.languageServers, installer }),
    snapshots(env) {
      state ??= join(realpathOrSelf(home), ".nyte");

      if (
        nests(env.cwd, state) ||
        (nests(state, env.cwd) && !nests(join(state, "worktrees"), env.cwd))
      )
        return undefined;
      const known = shared.get(env.cwd);

      if (known !== undefined) return known;
      const snapshots = localSnapshots(env.cwd, { store, git: options?.git });
      shared.set(env.cwd, snapshots);

      return snapshots;
    },
    worktrees: localWorktrees({ home, git: options?.git }),
    storage: localDiskCleanup({ home, git: options?.git }),
    realpath: (env, path) =>
      realpath(isAbsolute(path) ? path : join(env.cwd, path)).catch(() => null),
    async destroy() {
      throw new SdkError("unavailable", "A local folder is never torn down.");
    },
  };
}

function realpathOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

function nests(outer: string, inner: string): boolean {
  const path = relative(outer, inner);

  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function readTargetPath(target: WorkspaceTarget): string | null {
  return "path" in target && typeof target.path === "string" ? target.path : null;
}

async function readableDirectory(path: string): Promise<boolean> {
  const stats = await stat(path).catch(() => null);

  return (
    stats !== null &&
    stats.isDirectory() &&
    (await access(path, constants.R_OK | constants.X_OK).then(
      () => true,
      () => false,
    ))
  );
}

async function projectSources(root: string): Promise<readonly string[]> {
  const names = async (directory: string): Promise<readonly string[]> =>
    (await readdir(join(root, directory)).catch(() => [])).sort((left, right) =>
      left < right ? -1 : left > right ? 1 : 0,
    );

  const fileExists = async (path: string): Promise<boolean> =>
    (await stat(join(root, path)).catch(() => null))?.isFile() === true;

  const plugins = (await pluginFilesIn(join(root, ".nyte", "plugins"))).map((path) =>
    relative(root, path).split(sep).join("/"),
  );

  const skills = (
    await Promise.all(
      [".nyte/skills", ".agents/skills", ".gemini/skills"].map(async (directory) =>
        (
          await Promise.all(
            (await names(directory)).map(async (name) => {
              const path = `${directory}/${name}/SKILL.md`;

              return (await fileExists(path)) ? [path] : [];
            }),
          )
        ).flat(),
      ),
    )
  ).flat();

  const present = await Promise.all(
    ROOT_SOURCES.map(async (path) => ((await fileExists(path)) ? [path] : [])),
  );

  return [...plugins, ...skills, ...present.flat()];
}
