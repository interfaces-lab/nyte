import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Extension } from "@nyte-ai/sdk/server";

/** The switch that takes the skill, and every word about it, out of each agent's prompt. */
export const CODE_SKILL_SETTING = "code.skill";

/** The ID the server gives the prompt section that teaches an agent the command. */
export const CODE_SKILL_SECTION = "code/skill";

interface Command {
  readonly afterNyte: string;
  readonly inPrompt?: string;
  readonly inSkill: string;
}

const COMMANDS: readonly Command[] = [
  {
    afterNyte: "code refs <SYMBOL>",
    inPrompt: "every use and the declaration",
    inSkill:
      "every use of a symbol, and its declaration, marked `declaration:`. Run it before you delete a symbol or change a signature other code may use.",
  },
  {
    afterNyte: "code calls <SYMBOL>",
    inPrompt: "every call with its function; `--callees`: what it calls",
    inSkill:
      "every call of a function, as `path:line:column in <function>: <line>`. `--callees` lists what the function calls instead, once each, without calls through a value such as a parameter.",
  },
  {
    afterNyte: "code impls <SYMBOL>",
    inPrompt: "what implements it",
    inSkill:
      "the types that implement an interface, or the methods that implement a method. For TypeScript it is always partial: it lists what names the type, not everything that fits it.",
  },
  {
    afterNyte: "code types <SYMBOL>",
    inPrompt: "supertypes and subtypes",
    inSkill:
      "the types directly above and below a type, each row marked `supertype` or `subtype`. TypeScript servers answer unavailable: use `impls`.",
  },
  {
    afterNyte: "code def <SYMBOL>",
    inPrompt: "its definition",
    inSkill: "where a symbol is defined, with that line.",
  },
  {
    afterNyte: "code outline <FILE>",
    inPrompt: "what a file declares",
    inSkill:
      "what a file declares, as `line:column kind name`. Use it instead of reading a whole file to find a declaration, then read those lines.",
  },
  {
    afterNyte: "code symbols <QUERY>",
    inPrompt: "by part of a name",
    inSkill:
      "the symbols with the query in their name, when you know part of a name and not its file.",
  },
  {
    afterNyte: "code check [<PATH>...]",
    inPrompt: "errors",
    inSkill:
      "what the language servers find wrong in the files and folders you name. Name what you changed and what uses it: an edit can break another file, and with no path the whole repository is checked, which is slow in a large one. One row for each error, then one line that counts the warnings and hints not listed and names who checked. Clean is that one line. `--severity warning` lists more.",
  },
  {
    afterNyte: "code rename <SYMBOL> <NEW_NAME>",
    inPrompt: "renames it everywhere",
    inSkill: "renames a symbol in every file.",
  },
  {
    afterNyte:
      "code extract <FILE>:<L>[:<C>]-<L>[:<C>] --to function|method|variable|constant [--name <N>]",
    inPrompt: "turns lines or an expression into one",
    inSkill:
      "makes whole lines, `price.go:11-13`, or the code from a place to just after its last character, `price.go:11:2-13:3`, into something new that the rest then uses. Statements are taken whole and an expression exactly. `--to file` moves whole declarations to a new file. Without `--to`, a range that offers several extractions lists them and takes none: add `--kind`. Without `--name` the language server names what it makes, as `newFunction`.",
  },
  {
    afterNyte: "code inline <FILE>:<L>:<C>",
    inPrompt: "replaces a call by its body",
    inSkill:
      "replaces the call at that place by the function's body, or the use of a variable there by its value, and leaves the declaration. A name path is the declaration, where gopls inlines nothing.",
  },
  {
    afterNyte: "code move <SYMBOL> --to <FILE>",
    inPrompt: "moves it and fixes its uses",
    inSkill:
      "moves a declaration to a file, which is made when it is not there, with what the declaration needs, and rewrites its uses and their imports. The last line ends with what the language server leaves undone: gopls leaves the doc comment in the old file, so move that yourself.",
  },
  {
    afterNyte: "code signature <SYMBOL> --remove <P> | --order <P>,<Q>",
    inPrompt: "changes parameters in every call",
    inSkill:
      "removes parameters, or gives every one that stays in its new order, in the function and in every call. A parameter is its name or its number from 1. `--unused` removes the unused parameter at `<FILE>:<L>:<C>`. gopls refuses `--add` and `--results`, and removes a parameter only when the function still builds without it. Rename one with `rename`.",
  },
  {
    afterNyte: "code actions <FILE>:<L>:<C>",
    inPrompt: "what else is offered there; `act` does one",
    inSkill:
      "everything the language server offers at a place or a range, as `kind: title`, with `needs --input name=<VALUE>` for what an action asks first.",
  },
  {
    afterNyte: "code act <FILE>:<L>:<C> --kind <KIND>",
    inSkill:
      "does the one action of that kind, or of a kind under it, such as `refactor.rewrite.fillStruct` or `source.addTest`. `--title` picks among several of a kind, and `--input name=value` answers what it asks. An action that answers with something other than an edit prints that.",
  },
  {
    afterNyte: "code status [<PATH>]",
    inSkill: "the language servers for a file or the folder, what each lacks, and what to install.",
  },
  {
    afterNyte: "test [<PATH>...]",
    inPrompt: "failed tests with place and message",
    inSkill:
      "runs the tests of the packages at or under each path with their own runner (go test, vitest, bun test, node --test), the working directory's without one. One row for each failed test, `path:line name: message`, and each build error, then one line of counts. Nothing failed is that line alone. `--run <PATTERN>` runs some, `--full` prints all of a long message, `--cover` adds coverage, and `--uncovered <FILE>` prints the lines no test ran. Exit codes: 0 nothing failed, 3 a test failed or did not build, 4 partial, 5 unavailable.",
  },
  {
    afterNyte: "profile test <PATH> --bench <PATTERN>",
    inPrompt: "where time or memory went; `nyte profile top|peek|lines <ID>` asks it again",
    inSkill:
      "runs the benchmarks, or with `--run` the tests, of one package under its profiler and prints the functions that cost most, `path:line name flat cum`. `--kind heap|block|mutex` profiles something other than cpu. The last line has the profile's ID. Exit codes: 0 complete, 3 a profiled test failed, 4 partial, as with too few samples to say, 5 unavailable, as for vitest.",
  },
  {
    afterNyte: "profile top|peek|lines <ID>",
    inSkill:
      "answers again from a saved profile and runs nothing: `top` the functions that cost most, `peek <ID> <FUNCTION>` who called one and what it called, `lines <ID> <FUNCTION>` its lines that cost something.",
  },
];

const SEARCH = "Use text search for strings, comments and config keys";

const inPrompt = (code: boolean): string[] =>
  COMMANDS.filter(
    (command) => command.inPrompt !== undefined && command.afterNyte.startsWith("code ") === code,
  ).map((command) =>
    code
      ? `- \`${command.afterNyte.slice("code ".length)}\`: ${command.inPrompt}`
      : `\`nyte ${command.afterNyte}\`: ${command.inPrompt}.`,
  );

const prompt = (skill: string): string =>
  [
    "`nyte code` in your shell asks language servers:",
    ...inPrompt(true),
    `\`<SYMBOL>\`: \`[file:]Name.Member\` as \`server/cli/cli.go:env.report\`, or \`path:line:column\`. Last line: \`complete\` needs no confirming search, \`partial\` names what to search yourself, \`unavailable\` means the language server can't, as TypeScript's can't refactor beyond \`rename\`: search text or edit by hand, and don't retry. ${SEARCH}.`,
    ...inPrompt(false),
    `Refactor with \`rename\` to \`signature\`, not the edit tool; \`--plan\` only prints the diff. Run \`check\` and \`nyte test\` on what you changed before you say done. Reference: ${skill}`,
  ].join("\n");

const SKILL = [
  "---",
  "name: nyte-code",
  "description: Reference for nyte code, which asks language servers about symbols, checks files and refactors, and for nyte test and nyte profile. The prompt has what it takes to run them. Read this for the details of an answer, an edit, a test run or a profile.",
  "disable-model-invocation: true",
  "---",
  "",
  "# nyte code, nyte test, nyte profile",
  "",
  "Run them in your shell. For `nyte code` a language server answers, so the answer is about a symbol, not about text that looks like its name. Answers cover the repository your working directory is in. Paths you give and paths in rows are relative to your working directory.",
  "",
  ...COMMANDS.map((command) => `- \`nyte ${command.afterNyte}\`: ${command.inSkill}`),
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
  "A name several symbols share fails and lists each. Run it again with the path of the one you mean. Lines and columns count from 1, and a tab is one column.",
  "",
  "## Answers",
  "",
  "Rows start with a place, `path:line:column`. The last line says how much was checked:",
  "",
  "- `complete: ...`: all of it, so a confirming search adds nothing. For `refs`, `calls` and `rename` that is every file in the repository with the symbol's name in its text. A use under another name, as after an import that renames it, or one built from a string can still be missing.",
  "- `partial: ...; not checked: ...`: the rows are right, and there may be more. Search what the line names yourself, by paths from the top of the repository, before you rely on the list.",
  "- `unavailable: ...`: nothing was checked or changed. The language server isn't installed, lacks the operation, or refused in its words. The same command answers the same again: use text search, or make the edit by hand, and say a language server did not check the result.",
  "",
  "At most 100 rows print. The last line says when rows were left out, and `--all` prints every row. `--json` prints the full result.",
  "",
  "Exit codes: 0 complete, 3 `check` found errors, 4 partial, 5 unavailable, 2 a command that can't run as given, 1 another failure.",
  "",
  "## Edits",
  "",
  "`rename`, `extract`, `inline`, `move`, `signature` and `act` make the edit in every file and print `path: N edits` for each, or `path: created`. They never check the result: run `check`.",
  "",
  "- `--plan` changes nothing and prints the edit as a diff, with an ID in the last line. `--expect <ID>` then makes the edit only if it is still that one.",
  "- A partial answer changes nothing, and its last line says so: `--partial` makes the edit anyway, after you have looked at what was not checked.",
  "- `unavailable: gopls needs --to <FILE>` names the option to add. Rows above an unavailable line are the actions to choose from with `--kind`.",
  "- The TypeScript language server has `rename` and none of the others.",
  "",
].join("\n");

/**
 * Teaches agents the `nyte code`, `nyte test` and `nyte profile` commands: one prompt section that
 * is enough to run them, and a skill that is their reference. Both are registered only while the owner's switch is on, so the extension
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
      description: "Teaches agents the nyte code, nyte test and nyte profile commands.",
      settings: [
        {
          id: CODE_SKILL_SETTING,
          title: "Code skill",
          description:
            "Agents are told of nyte code, which asks language servers about symbols, checks files and refactors, of nyte test and nyte profile, and of the skill that is their reference. When off, nothing about them is added to a prompt.",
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
