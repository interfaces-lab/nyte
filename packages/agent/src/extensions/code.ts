import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Extension } from "@nyte-ai/sdk/server";

/** The switch that takes the skill, and every word about it, out of each agent's prompt. */
export const CODE_SKILL_SETTING = "code.skill";

/** The ID the server gives the prompt section that teaches an agent the command. */
export const CODE_SKILL_SECTION = "code/skill";

interface Command {
  readonly usage: string;
  readonly inPrompt: string;
  readonly inSkill: string;
}

const COMMANDS: readonly Command[] = [
  {
    usage: "refs <SYMBOL>",
    inPrompt: "every use and the declaration",
    inSkill:
      "every use of a symbol, and its declaration, marked `declaration:`. Run it before you delete a symbol or change a signature other code may use.",
  },
  {
    usage: "calls <SYMBOL>",
    inPrompt: "every call with its function; `--callees`: what it calls",
    inSkill:
      "every call of a function, as `path:line:column in <function>: <line>`. `--callees` lists what the function calls instead, once each, without calls through a value such as a parameter.",
  },
  {
    usage: "impls <SYMBOL>",
    inPrompt: "what implements it",
    inSkill:
      "the types that implement an interface, or the methods that implement a method. For TypeScript it is always partial: it lists what names the type, not everything that fits it.",
  },
  {
    usage: "types <SYMBOL>",
    inPrompt: "supertypes and subtypes",
    inSkill:
      "the types directly above and below a type, each row marked `supertype` or `subtype`. TypeScript servers answer unavailable: use `impls`.",
  },
  {
    usage: "def <SYMBOL>",
    inPrompt: "its definition",
    inSkill: "where a symbol is defined, with that line.",
  },
  {
    usage: "outline <FILE>",
    inPrompt: "what a file declares",
    inSkill:
      "what a file declares, as `line:column kind name`. Use it instead of reading a whole file to find a declaration, then read those lines.",
  },
  {
    usage: "symbols <QUERY>",
    inPrompt: "by part of a name",
    inSkill:
      "the symbols with the query in their name, when you know part of a name and not its file.",
  },
  {
    usage: "rename <SYMBOL> <NEW_NAME>",
    inPrompt: "everywhere; `--plan`: the diff only",
    inSkill:
      "renames a symbol in every file and prints `path: N edits` for each. A partial answer changes nothing unless you add `--partial`, and its last line says so. `--plan` prints the diff and an ID, and `--expect <ID>` then makes that edit only if it is still the same. It never checks the result: run `check`.",
  },
  {
    usage: "check [<PATH>...]",
    inPrompt: "errors; run it on what you changed before you say done",
    inSkill:
      "what the language servers find wrong in the files and folders you name. Name what you changed and what uses it: an edit can break another file, and with no path the whole repository is checked, which is slow in a large one. One row for each error, then one line that counts the warnings and hints not listed and names who checked. Clean is that one line. `--severity warning` lists more.",
  },
  {
    usage: "status [<PATH>]",
    inPrompt: "the language servers",
    inSkill: "the language servers for a file or the folder, what each lacks, and what to install.",
  },
];

const SEARCH = "Use text search for strings, comments and config keys";

const prompt = (skill: string): string =>
  [
    "`nyte code` in your shell asks language servers about symbols:",
    ...COMMANDS.map((command) => `- \`${command.usage}\`: ${command.inPrompt}`),
    `\`<SYMBOL>\`: \`[file:]Name.Member\` as \`server/cli/cli.go:env.report\`, or \`path:line:column\`. An answer's last line: \`complete\` needs no confirming search, \`partial\` names what to search yourself, \`unavailable\` means use text search. ${SEARCH}. More detail, if you need it: ${skill}`,
  ].join("\n");

const SKILL = [
  "---",
  "name: nyte-code",
  "description: Reference for the nyte code command, which asks language servers about symbols, checks files and renames. The prompt has what it takes to run it. Read this for the details of an answer, a rename or a check.",
  "disable-model-invocation: true",
  "---",
  "",
  "# nyte code",
  "",
  "Run `nyte code <command>` in your shell. A language server answers, so the answer is about a symbol, not about text that looks like its name. Answers cover the repository your working directory is in. Paths you give and paths in rows are relative to your working directory.",
  "",
  ...COMMANDS.map((command) => `- \`nyte code ${command.usage}\`: ${command.inSkill}`),
  "",
  `${SEARCH}, for file names, and for anything else that is not a symbol in code.`,
  "",
  "## Symbols",
  "",
  "`<SYMBOL>` is a name path, the symbol's name after the names of what it is inside, or a place its name is written:",
  "",
  "- `Language.Request`, or with its file first, `server/cli/cli.go:env.report`",
  "- `server/cli/cli.go:75:9`, as rows print places",
  "",
  "A name several symbols share fails and lists each. Run it again with the path of the one you mean.",
  "",
  "## Answers",
  "",
  "Rows start with a place, `path:line:column`. The last line says how much was checked:",
  "",
  "- `complete: ...`: all of it, so a confirming search adds nothing. For `refs`, `calls` and `rename` that is every file in the repository with the symbol's name in its text. A use under another name, as after an import that renames it, or one built from a string can still be missing.",
  "- `partial: ...; not checked: ...`: the rows are right, and there may be more. Search what the line names yourself, by paths from the top of the repository, before you rely on the list.",
  "- `unavailable: ...`: nothing was checked or changed, most often because the language server isn't installed or lacks the operation. Use text search, and say the result was not checked by a language server.",
  "",
  "At most 100 rows print. The last line says when rows were left out, and `--all` prints every row. `--json` prints the full result.",
  "",
  "Exit codes: 0 complete, 3 `check` found errors, 4 partial, 5 unavailable, 2 a command that can't run as given, 1 another failure.",
  "",
].join("\n");

/**
 * Teaches agents the `nyte code` command: one prompt section that is enough to run it, and a skill
 * that is its reference. Both are registered only while the owner's switch is on, so the extension
 * starts without them and takes itself over once it is told its setting. `replace` registers the
 * extension anew.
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
            "Agents are told of the nyte code command, which asks language servers about symbols, checks files and renames, and of the skill that is its reference. When off, nothing about it is added to a prompt.",
          page: "server",
          section: "Agents",
          type: "switch",
          default: true,
        },
      ],
      ...(taught
        ? { skills: [skillDir], prompts: [{ id: "skill", order: 85, text: prompt(skill) }] }
        : {}),
    },
    settings(values) {
      const wanted = values[CODE_SKILL_SETTING] === true;

      if (wanted !== taught) replace(build(wanted));
    },
  });

  return build(false);
}
