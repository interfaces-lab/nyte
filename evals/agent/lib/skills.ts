import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";

interface Skill {
  readonly name: string;
  readonly description: string;
  readonly manual: boolean;
  readonly dir: string;
}

const INTRO =
  "Skills: when a skill's name or description matches the task, read <folder>/<skill>/SKILL.md. Use one marked * only when the user names it.";
const PROJECT_FOLDERS = [".nyte/skills", ".agents/skills", ".gemini/skills"];
const EXTENSION_FOLDER = "~/.nyte/agent/skills";
const USER_FOLDER = "~/.agents/skills";
const SUB_SKILL_DEPTH = 5;
const DESCRIPTION_BYTES = 250;

/** Renders the skills section as server/modules/resources does, with the home's skills taken from the env folder. */
export function skillsSection(folder: string, env: string): string {
  const project = projectSkills(folder);
  const hidden = new Set(project.map((skill) => skill.name));
  const home = homeLines(env, hidden);
  const extension = home.filter((line) => line.startsWith(`In ${EXTENSION_FOLDER}`));
  return [
    INTRO,
    ...extension,
    ...projectLines(project),
    ...home.filter((line) => !extension.includes(line)),
  ].join("\n");
}

/** Points paths of home skills at the attempt's copy, or at the real home when it has none. */
export function redirectSkills(text: string, skills: string, agentHome: string): string {
  const homes = ["~", "$HOME", "${HOME}", homedir(), agentHome].map((home) => RegExp.escape(home));
  const skill = new RegExp(
    `(?:${homes.join("|")})/(\\.nyte/agent/skills|\\.agents/skills)/([\\w.-]+)`,
    "gu",
  );
  return text.replaceAll(skill, (_match, folder: string, name: string) => {
    const copy = path.join(skills, name);
    return existsSync(copy) ? copy : path.join(homedir(), folder, name);
  });
}

function homeLines(env: string, hidden: ReadonlySet<string>): string[] {
  const listed = new Set<string>();
  const lines = readFileSync(path.join(env, "skills.txt"), "utf8")
    .split("\n")
    .filter((line) => line.startsWith("In "))
    .map((line) => {
      const [folder = "", names = ""] = line.split(/: (.*)/u);
      const kept = names.split(", ").filter((entry) => {
        const name = entry.replace(/\*$/u, "").replace(/ \(.*\)$/u, "");
        listed.add(name);
        return !hidden.has(name);
      });
      return { folder, kept };
    });
  const added = readdirSync(path.join(env, "skills"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !listed.has(entry.name) && !hidden.has(entry.name))
    .flatMap((entry) => readSkill(path.join(env, "skills", entry.name), entry.name))
    .map(label);
  lines.find(({ folder }) => folder === `In ${USER_FOLDER}`)?.kept.push(...added);
  return lines
    .filter(({ kept }) => kept.length > 0)
    .map(({ folder, kept }) => `${folder}: ${kept.join(", ")}`);
}

function projectLines(skills: readonly Skill[]): string[] {
  const groups = Map.groupBy(skills, (skill) => path.dirname(skill.dir));
  return [...groups]
    .toSorted(([left], [right]) => compare(left, right))
    .flatMap(([folder, members]) => [
      `In ${folder}:`,
      ...members
        .toSorted((left, right) => compare(left.name, right.name))
        .map((skill) =>
          skill.description === ""
            ? `- ${label(skill)}`
            : `- ${label(skill)}: ${clipDescription(skill.description)}`,
        ),
    ]);
}

function label(skill: Skill): string {
  const folder = path.basename(skill.dir);
  const name = path.posix.basename(skill.name) === folder ? "" : ` (${skill.name})`;
  return `${folder}${name}${skill.manual ? "*" : ""}`;
}

function clipDescription(description: string): string {
  const bytes = Buffer.from(description);
  if (bytes.length <= DESCRIPTION_BYTES) return description;
  return `${bytes
    .subarray(0, DESCRIPTION_BYTES)
    .toString("utf8")
    .replace(/\uFFFD+$/u, "")}…`;
}

function projectSkills(folder: string): Skill[] {
  const seen = new Set<string>();
  const found = PROJECT_FOLDERS.flatMap((name) => {
    const base = path.join(folder, name);
    if (!existsSync(base)) return [];
    return subFolders(base).flatMap((entry) => {
      const dir = path.join(base, entry);
      const real = realpathSync(dir);
      if (seen.has(real)) return [];
      seen.add(real);
      return [...readSkill(dir, entry), ...subSkills(dir, entry, SUB_SKILL_DEPTH)];
    });
  });
  const names = new Set<string>();
  return found.filter((skill) => !names.has(skill.name) && names.add(skill.name));
}

function subSkills(dir: string, prefix: string, depth: number): Skill[] {
  if (depth === 0) return [];
  return subFolders(dir).flatMap((entry) => {
    const at = path.join(dir, entry);
    const name = `${prefix}/${entry}`;
    return [
      ...readSkill(at, name).map((skill) => ({ ...skill, name })),
      ...subSkills(at, name, depth - 1),
    ];
  });
}

function subFolders(dir: string): string[] {
  return readdirSync(dir)
    .filter((name) => !name.startsWith(".") && name !== "node_modules")
    .filter((name) => statSync(path.join(dir, name), { throwIfNoEntry: false })?.isDirectory())
    .toSorted(compare);
}

function readSkill(dir: string, fallback: string): Skill[] {
  const file = path.join(dir, "SKILL.md");
  if (!existsSync(file)) return [];
  const fields = frontMatter(readFileSync(file, "utf8"));
  return [
    {
      name: fields.get("name") ?? fallback,
      description: fields.get("description") ?? "",
      manual: fields.get("disable-model-invocation") === "true",
      dir,
    },
  ];
}

function frontMatter(content: string): Map<string, string> {
  const block = /^---\r?\n(.*?)\r?\n---(?:\r?\n|$)/su.exec(content)?.[1] ?? "";
  const lines = block.replaceAll("\r\n", "\n").split("\n");
  const fields = new Map<string, string>();
  for (let at = 0; at < lines.length; at += 1) {
    const pair = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/u.exec(lines[at] ?? "");
    if (pair === null) continue;
    const more: string[] = [];
    while (at + 1 < lines.length && /^(?:\s|$)/u.test(lines[at + 1] ?? "")) {
      at += 1;
      more.push((lines[at] ?? "").trim());
    }
    const value = scalar((pair[2] ?? "").trim(), more);
    if (value !== "") fields.set(pair[1] ?? "", value);
  }
  return fields;
}

function scalar(first: string, more: readonly string[]): string {
  if (first.startsWith("|")) return more.join("\n").trim();
  if (first.startsWith(">")) return fold(more);
  const text = fold([first, ...more]);
  if (/^".*"$/su.test(text)) {
    return text
      .slice(1, -1)
      .replaceAll(/\\(["\\])/gu, "$1")
      .trim();
  }
  if (/^'.*'$/su.test(text)) return text.slice(1, -1).replaceAll("''", "'").trim();
  return text;
}

function fold(lines: readonly string[]): string {
  let text = "";
  for (const line of lines) {
    if (line === "") text += "\n";
    else text += text === "" || text.endsWith("\n") ? line : ` ${line}`;
  }
  return text.trim();
}

function compare(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left), Buffer.from(right));
}
