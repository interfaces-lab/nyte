import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import type { AgentSetup } from "./setup.ts";
import { skillsSection } from "./skills.ts";

interface Section {
  readonly id: string;
  readonly order: number;
  readonly text: string;
}

const IDENTITY = "You are Claude Code, Anthropic's official CLI for Claude.";
const CONTEXT_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

/** Builds the system prompt as systemPrompt in packages/agent/src/api/engine.ts does. */
export function systemPrompt(
  setup: Pick<AgentSetup, "folder" | "home" | "env" | "omitSections">,
): string {
  const { folder, home, env, omitSections } = setup;
  const sections: Section[] = [
    ...staticSections(path.join(env, "sections")),
    ...projectContext(folder, home),
    { id: "skills", order: 90, text: skillsSection(folder, env) },
    {
      id: "cwd",
      order: 100,
      text: `The workspace root is ${folder}. Tool paths are relative to it.`,
    },
  ];
  const body = sections
    .filter((section) => !omitSections.includes(section.id))
    .toSorted((left, right) => left.order - right.order || left.id.localeCompare(right.id))
    .map((section) => {
      const tag = `${String(section.order).padStart(4, "0")}-${section.id}`;
      return `<${tag}>\n${section.text}\n</${tag}>`;
    });
  return [IDENTITY, ...body].join("\n\n");
}

function staticSections(dir: string): Section[] {
  return readdirSync(dir).flatMap((file) => {
    const [, order, id] = /^(\d{4})-(.+)\.md$/u.exec(file) ?? [];
    if (order === undefined || id === undefined) return [];
    const text = readFileSync(path.join(dir, file), "utf8").replace(/\n$/u, "");
    return [{ id: id.replace(".", "/"), order: Number(order), text }];
  });
}

function projectContext(folder: string, home: string): Section[] {
  const ancestors: string[] = [];
  for (let at = folder; at !== path.dirname(at); at = path.dirname(at)) {
    ancestors.unshift(path.dirname(at));
  }
  const files = [path.join(home, ".nyte"), ...ancestors, folder].flatMap((dir) => {
    const name = CONTEXT_NAMES.find((each) => existsSync(path.join(dir, each)));
    return name === undefined ? [] : [path.join(dir, name)];
  });
  if (files.length === 0) return [];
  const unique = [...new Map(files.map((file) => [realpathSync(file), file] as const)).values()];
  const text = [
    "Instructions from the user and the project, in order; later files are more specific:",
    ...unique.map((file) => `# ${file}\n\n${readFileSync(file, "utf8").trim()}`),
  ].join("\n\n");
  return [{ id: "project-context", order: 10, text }];
}
