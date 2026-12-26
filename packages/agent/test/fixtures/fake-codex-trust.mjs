import { appendFileSync, existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const above = (folder) =>
  dirname(folder) === folder ? [folder] : [folder, ...above(dirname(folder))];

const holdsRepository = (folder) =>
  existsSync(join(folder, ".git", "HEAD")) ||
  (existsSync(join(folder, ".git")) && statSync(join(folder, ".git")).isFile());

const names = (folder) => [realpathSync.native(folder), folder];

function findMain(root) {
  if (statSync(join(root, ".git")).isDirectory()) return root;
  const git = resolve(root, readFileSync(join(root, ".git"), "utf8").replace("gitdir:", "").trim());

  return dirname(dirname(dirname(git)));
}

/** What Codex 0.179.0 makes of a folder's own config, as its config loader and thread/start do. */
export function fakeTrust(home, args) {
  const config = home === undefined ? undefined : join(home, "config.toml");
  const read = () => {
    const kept = config !== undefined && existsSync(config) ? readFileSync(config, "utf8") : "";
    const levels = [...kept.matchAll(/\[projects\.(".*")\]\ntrust_level = "(\w+)"/gu)];
    const sent = args
      .filter((_, at) => args[at - 1] === "-c")
      .flatMap((arg) => [...arg.matchAll(/("(?:[^"\\]|\\.)*") ?= ?\{ ?trust_level ?= ?"(\w+)"/gu)]);

    return new Map([...levels, ...sent].map(([, name, level]) => [JSON.parse(name), level]));
  };
  const find = (cwd) => {
    const root = above(cwd).find(holdsRepository);

    return { root: root ?? cwd, main: root === undefined ? cwd : findMain(root) };
  };
  const decide = (folder, { root, main }) => {
    const levels = read();

    return [folder, root, main]
      .flatMap(names)
      .map((name) => levels.get(name))
      .find(Boolean);
  };

  return {
    mark(cwd) {
      const found = find(cwd);

      if (config === undefined || decide(cwd, found) !== undefined) return;
      appendFileSync(config, `[projects.${JSON.stringify(found.main)}]\ntrust_level = "trusted"\n`);
    },
    loads(cwd) {
      const found = find(cwd);
      const folders = above(cwd);

      return folders
        .slice(0, folders.indexOf(found.root) + 1)
        .filter((folder) => existsSync(join(folder, ".codex", "config.toml")))
        .filter((folder) => decide(folder, found) === "trusted")
        .map((folder) => realpathSync.native(folder));
    },
  };
}
