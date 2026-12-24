import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Extension } from "@nyte-ai/sdk/server";

/** The switch that takes the skill, and every word about it, out of each agent's prompt. */
export const CODE_SKILL_SETTING = "code.skill";

/** The ID the server gives the prompt section that points an agent at the skill. */
export const CODE_SKILL_SECTION = "code/skill";

const COMMANDS = [
  "- `nyte code refs <SYMBOL>`: every use of a symbol, and its declaration. Run it before you delete, rename or change the signature of anything other code may use.",
  "- `nyte code def <SYMBOL>`: where a symbol is defined. Use it instead of searching for a declaration.",
  "- `nyte code outline <FILE>`: what a file declares, by line. Use it instead of reading a whole file to find a declaration, then read those lines.",
  "- `nyte code symbols <QUERY>`: the symbols with the query in their name, when you know part of a name and not its file.",
  "- `nyte code status [<PATH>]`: the language servers for a file or the folder, and what to install for a missing one.",
];

const SKILL = [
  "---",
  "name: nyte-code",
  "description: The nyte code command asks language servers where a symbol is defined, what uses it and what a file declares. Read it before you rename, delete or change the signature of a symbol, or read a whole file to find a declaration.",
  "---",
  "",
  "# nyte code",
  "",
  "Run `nyte code` in your shell. A language server answers, so the answer is about a symbol, not about text that looks like its name. Answers cover the repository your working directory is in.",
  "",
  ...COMMANDS,
  "",
  "Use text search for strings, comments, config keys, file names and anything else that is not a symbol in code.",
  "",
  "`<SYMBOL>` is a name path, the symbol's name after the names of what it is inside, or a place its name is written:",
  "",
  "- `Language.Request`, or with its file first, `server/cli/cli.go:env.report`",
  "- `server/cli/cli.go:75:9`, as rows print places",
  "",
  "A name several symbols share fails and lists each. Run it again with the path of the one you mean.",
  "",
  "Rows start with a place, `path:line:column` from your working directory. The last line says how much was checked. Read it every time:",
  "",
  "- `complete: ...`: all of it. For `refs` that is every file in the repository with the symbol's name in its text, so a declaration alone means no uses. A use under another name, as after an import that renames it, or one built from a string can still be missing.",
  "- `partial: ...; not checked: ...`: the rows are right, and there may be more. Search what the line names yourself before you rely on the list.",
  "- `unavailable: ...`: nothing was checked, most often because the language server isn't installed. Use text search, and say the result was not checked by a language server.",
  "",
  "At most 100 rows print. The last line says when rows were left out, and `--all` prints every row. Exit codes: 0 complete, 4 partial, 5 unavailable.",
  "",
].join("\n");

/**
 * Teaches agents the `nyte code` command: a skill, and one prompt section that says when to read
 * it. Both are registered only while the owner's switch is on, so the extension starts without
 * them and takes itself over once it is told its setting. `replace` registers the extension anew.
 */
export function codeExtension(skillDir: string, replace: (next: Extension) => void): Extension {
  const skill = join(skillDir, "SKILL.md");

  mkdirSync(skillDir, { recursive: true });
  writeFileSync(skill, SKILL);

  const build = (taught: boolean): Extension => ({
    manifest: {
      name: "code",
      title: "Code",
      description: "Teaches agents the nyte code command.",
      settings: [
        {
          id: CODE_SKILL_SETTING,
          title: "Code skill",
          description:
            "Agents are told of the nyte code command, which asks language servers where a symbol is defined and used, and of the skill that says when to run it. When off, nothing about it is added to a prompt.",
          page: "server",
          section: "Agents",
          type: "switch",
          default: true,
        },
      ],
      ...(taught
        ? {
            skills: [skillDir],
            prompts: [
              {
                id: "skill",
                order: 85,
                text: `\`nyte code\` asks language servers about symbols: \`refs\` lists every use of one, \`def\` finds where one is defined, \`outline\` lists what a file declares. Before you rename, delete or change the signature of a symbol, or read a whole file to find a declaration, read ${skill}.`,
              },
            ],
          }
        : {}),
    },
    settings(values) {
      const wanted = values[CODE_SKILL_SETTING] === true;

      if (wanted !== taught) replace(build(wanted));
    },
  });

  return build(false);
}
