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
      "every use of a symbol, and its declaration, marked `declaration:`, or `twin declaration:` where it is declared again for another build, as in a file for another system. Run it before you delete a symbol or change a signature other code may use.",
  },
  {
    afterNyte: "code calls <SYMBOL>",
    inPrompt: "every call with its function; `--callees`: what it calls",
    inSkill:
      "every call of a function, as `path:line:column in <function>: <line>`. `--callees` lists what the function calls instead, once each, without calls through a value such as a parameter. Calls in files that are not the repository's own, as under node_modules, are counted in the last line, and `--outside` lists them.",
  },
  {
    afterNyte: "code impls <SYMBOL>",
    inPrompt: "what implements it",
    inSkill:
      "the types that implement an interface, or the methods that implement a method. For TypeScript it is always partial: it lists what names the type, not everything that fits it. Those outside the repository's own files, as in a library, are counted in the last line, and `--outside` lists them.",
  },
  {
    afterNyte: "code types <SYMBOL>",
    inPrompt: "supertypes and subtypes",
    inSkill:
      "the types directly above and below a type, each row marked `supertype` or `subtype`. Supertypes are listed wherever they are, and subtypes outside the repository's own files only with `--outside`. TypeScript servers answer unavailable: use `impls`.",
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
      "what the language servers find wrong in the files and folders you name, and what the checkers the repository declares find there, such as its linter. Name what you changed and what uses it: an edit can break another file, and with no path the whole repository is checked, which is slow in a large one. One row for each error, then one line that counts the warnings and hints not listed and names who checked. Clean is that one line. `--severity warning` lists more.",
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
    afterNyte: "code fix <FILE>:<L>:<C>",
    inSkill:
      "makes the language server's fix for the finding `check` lists at that place. One fix is taken. Several are listed as `quickfix: <title>` and none is taken: add `--title`. `--code` says which finding where several are at the place. `fix <PATH>`, or `fix` alone, makes every fix the language server makes in one go, which for gopls is few. A finding with no fix answers unavailable, as most TypeScript errors do: edit by hand.",
  },
  {
    afterNyte: "code implement <SYMBOL> --interface <I>",
    inSkill:
      "adds a method for each one the interface has and the type lacks, with a body that panics, for you to fill in. Name the interface in full, as `io.Reader`, or short when only one has the name: several are listed. `--type-argument` gives a generic interface its types, in order. For a TypeScript class that says it implements an interface, leave `--interface` out.",
  },
  {
    afterNyte: "code generate test <SYMBOL>",
    inSkill:
      "writes a table test for the function into the package's test file, with the cases left for you to add, also where a test of that name exists, which then does not build. `generate fill <FILE>:<L>:<C>` writes every field the struct literal there leaves out. gopls has both, and the TypeScript server neither.",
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
    afterNyte: "code format [<PATH>...]",
    inSkill:
      "formats files as their language server does, gopls as gofmt. It reads no formatter configuration: where the repository has a formatter of its own, run that.",
  },
  {
    afterNyte: "code imports [<PATH>...]",
    inSkill:
      "removes the imports nothing uses and sorts the rest, and with gopls adds the ones the code needs.",
  },
  {
    afterNyte: "code deps [<PATH>]",
    inSkill:
      "lists from the manifest, go.mod for gopls, each dependency a newer version of is to be had, `go.mod:7:2 upgrade <module> <version> to <latest>`, and each known vulnerability in a version in use, with its ID, the version that fixes it and whether the code reaches the weak function, at the call that does. It reaches the network. No upgrade listed is partial: gopls is silent when it can't reach the module proxy. `--upgrades` or `--vulnerabilities` lists one kind.",
  },
  {
    afterNyte: "code upgrade [<PATH>] <MODULE> <VERSION>",
    inSkill:
      "edits the manifest, and what goes with it, to ask for that version of a dependency, as `go get` does for go.mod and go.sum.",
  },
  {
    afterNyte: "code tidy [<PATH>]",
    inSkill:
      "edits the manifest to what the code needs, as `go mod tidy` does, or says `complete: nothing to change`.",
  },
  {
    afterNyte: "code status [<PATH>]",
    inSkill: "the language servers for a file or the folder, what each lacks, and what to install.",
  },
  {
    afterNyte: "test [<PATH>...]",
    inPrompt: "failed tests with place and message",
    inSkill:
      "runs the tests of the packages at or under each path with their own runner (go test, vitest, bun test, node --test), the working directory's without one. One row for each failed test, `path:line name: message`, and each build error, then one line of counts. Nothing failed is that line alone. `--run <PATTERN>` runs some, `--full` prints all of a long message, `--cover` adds coverage, and `--uncovered <FILE>` prints the lines no test ran. `no runner for <PATH> and 3 more` counts packages that declare no tests, and `--all` names them. Exit codes: 0 nothing failed, 3 a test failed or did not build, 4 partial, as when no test `--run` names ran, 5 unavailable.",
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
  {
    afterNyte: "debug test [<PATH>] --run <PATTERN> --break <FILE>:<L> --eval <EXPR>",
    inPrompt:
      "what a test holds at a line, with its callers and locals, in place of adding prints and running it again; `--log '<FILE>:<L>=x is {x}'` prints at every run of the line",
    inSkill:
      "runs the tests of the package at the path, the working directory's without one, under the debug adapter for their language, to the first `--break` they get to or to a panic. Rows start with `at` where it stopped, `from` each caller in the repository, `local` each variable there, `eval` each `--eval`, `out` what the program printed. Then one line, and the program is ended. `--break` and `--eval` may be given again; `--when <EXPR>` and `--hits <N>` stop only where a condition holds, or the Nth time. A value is cut at 120 bytes, 400 for an `--eval`. Exit codes: 0 stopped, 3 the tests ended and the line was never reached, 4 partial, as for an expression that was not evaluated, 5 unavailable, as for a line with no code, tests that do not build, or a file no adapter that is ready debugs. `nyte debug adapters` lists the adapters and what to install: dlv debugs Go, and js-debug JavaScript and TypeScript under vitest and node, not bun. `nyte debug adapters --install js-debug` fetches it, once.",
  },
  {
    afterNyte: "debug test [<PATH>] --run <PATTERN> --log '<FILE>:<L>=<MESSAGE>'",
    inSkill:
      "runs the tests to their end and prints a `log` row each time the line runs, with each `{expression}` in the message evaluated.",
  },
  {
    afterNyte: "debug run <PROGRAM> [-- <ARGUMENT>...]",
    inSkill:
      "the same for a main package or a script, with its arguments after `--`. It takes the options of `debug test` but `--run`.",
  },
  {
    afterNyte: "debug test|run ... --keep",
    inSkill:
      "leaves the program as it is, and the last line ends in `kept as <ID>`. `debug continue <ID> [--to <FILE>:<L>]`, `next <ID>`, `step <ID>`, `out <ID>` and `pause <ID>` then move it and print the next stop, with `--eval`. `debug eval <ID> <EXPR>...`, `stack <ID>`, `vars <ID> [<FRAME>]` and `threads <ID>` ask about where it is, `set <ID> <NAME> <VALUE>` sets a variable, `break <ID> <FILE>:<L>` sets a breakpoint, and `stop <ID>` ends it. Of several threads that stopped, `continue` goes to the next. It also ends with the chat's run, or after 10 minutes with no command for it, and a chat keeps 4 at most. The owner can open it in the editor and move it: your next command for it then does nothing and says where it is, and the one after goes on from there. Keep a program only when one stop is not enough. `--eval`, `--when` and `--log` run code in the program, and can change what it does.",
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

function prompt(skill: string): string {
  const taught = [
    "`nyte code` in your shell asks language servers:",
    ...inPrompt(true),
    `\`<SYMBOL>\`: \`[file:]Name.Member\` as \`server/cli/cli.go:env.report\`, or \`path:line:column\`. Last line: \`complete\` needs no confirming search, \`partial\` names what to search yourself, \`unavailable\` means the language server can't, as TypeScript's can't refactor beyond \`rename\`: search text or edit by hand, and don't retry. ${SEARCH}.`,
    ...inPrompt(false),
    "Refactor with `rename` to `signature`, not the edit tool; `--plan` only prints the diff. Run `check` and `nyte test` on what you changed before you say done.",
  ].join("\n");
  const only = COMMANDS.map(
    (command) => /^code (?<name>[a-z]+)/u.exec(command.afterNyte)?.groups?.["name"],
  )
    .filter((name) => name !== undefined && !taught.includes(`\`${name}`))
    .map((name) => `\`${name}\``);

  return `${taught} Reference, also for ${only.join(", ")}: ${skill}`;
}

const SKILL = [
  "---",
  "name: nyte-code",
  "description: Reference for nyte code, which asks language servers about symbols, checks and fixes files, refactors and lists dependencies, and for nyte test, nyte profile and nyte debug. The prompt has what it takes to run most of them. Read this for the details of an answer, an edit, a test run, a profile or a stop in a debugger.",
  "disable-model-invocation: true",
  "---",
  "",
  "# nyte code, nyte test, nyte profile, nyte debug",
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
  "- `partial: ...; not checked: ...`: the rows are right, and there may be more. Search what the line names yourself, by paths from the top of the repository, before you rely on the list. Where it says `<file> and 3 more`, `--all` names each on a line of its own, `not checked: <file> (<why>)`.",
  "- `unavailable: ...`: nothing was checked or changed. The language server isn't installed, lacks the operation, or refused in its words. The same command answers the same again: use text search, or make the edit by hand, and say a language server did not check the result.",
  "",
  "At most 100 rows print. The last line says when rows were left out, and `--all` prints every row. `--json` prints the full result.",
  "",
  "Exit codes: 0 complete, 3 `check` found errors, 4 partial, 5 unavailable, 2 a command that can't run as given, 1 another failure.",
  "",
  "## Edits",
  "",
  "`rename`, `extract`, `inline`, `move`, `signature`, `act`, `fix`, `implement`, `generate`, `format`, `imports`, `upgrade` and `tidy` make the edit in every file and print `path: N edits` for each, or `path: created`. They never check the result: run `check`.",
  "",
  "- `--plan` changes nothing and prints the edit as a diff, with an ID in the last line. `--expect <ID>` then makes the edit only if it is still that one.",
  "- A partial answer changes nothing, and its last line says so: `--partial` makes the edit anyway, after you have looked at what was not checked.",
  "- `unavailable: gopls needs --to <FILE>` names the option to add. Rows above an unavailable line are the actions to choose from, with `--kind`, or with `--title` where they have one kind, as fixes do.",
  "- The TypeScript language server has `rename`, `format`, `imports`, `implement` and `fix` for some errors, and none of the others.",
  "",
  "## What a repository declares",
  "",
  "A repository may declare checkers, test runners and how its language servers start in `.nyte/code.json`, which is used once its owner trusts the folder. Until then a last line ends in what was left out, as `; .nyte/code.json declares how gopls starts, not used: the folder is not trusted`, and `check` is partial for the checkers not run. Only the owner can trust a folder: say what was left out.",
  "",
].join("\n");

/**
 * Teaches agents the `nyte code`, `nyte test`, `nyte profile` and `nyte debug` commands: one prompt section that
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
      description: "Teaches agents the nyte code, nyte test, nyte profile and nyte debug commands.",
      settings: [
        {
          id: CODE_SKILL_SETTING,
          title: "Code skill",
          description:
            "Agents are told of nyte code, which asks language servers about symbols, checks files and refactors, of nyte test, nyte profile and nyte debug, and of the skill that is their reference. When off, nothing about them is added to a prompt.",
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
