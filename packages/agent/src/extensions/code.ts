import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Extension } from "@nyte-ai/sdk/server";

/** The switch that takes the skill, and every word about it, out of each agent's prompt. */
export const CODE_SKILL_SETTING = "code.skill";

/** The ID the server gives the prompt section that teaches an agent the command. */
export const CODE_SKILL_SECTION = "code/skill";

interface Command {
  readonly afterNyte: string;
  readonly inSkill: string;
}

const COMMANDS: readonly Command[] = [
  {
    afterNyte: "code show <SYMBOL>...",
    inSkill:
      "the whole declaration of each symbol, with the comment above it, under `path:first-last kind name`. `report` finds `env.report` too. `--refs` adds each function or other declaration that uses them, once, with the lines the uses are on: whole up to 24 lines, and else its first lines and 3 around each use, with `... 41-98` for what is left out. The more uses, the fewer lines around each. At most 20,000 characters print, 9,000 of a partial answer, and `--all` prints everything whole.",
  },
  {
    afterNyte: "code refs <SYMBOL>...",
    inSkill:
      "every use of a symbol, and its declaration, marked `declaration:`, or `twin declaration:` where it is declared again for another build, as in a file for another system. `show --refs` prints the code around each.",
  },
  {
    afterNyte: "code calls <SYMBOL>...",
    inSkill:
      "every call of a function, as `path:line:column in <function>: <line>`. `--callees` lists what the function calls instead, once each, without calls through a value such as a parameter. Calls outside the repository's own files, as under node_modules, are counted in the last line, and `--outside` lists them.",
  },
  {
    afterNyte: "code impls <SYMBOL>...",
    inSkill:
      "the types that implement an interface, or the methods that implement a method. For TypeScript it is always partial: it lists what names the type, not everything that fits it. `--outside` as for `calls`.",
  },
  {
    afterNyte: "code types <SYMBOL>",
    inSkill:
      "the types directly above and below a type, each row marked `supertype` or `subtype`. `--outside` lists subtypes outside the repository's own files too. TypeScript servers answer unavailable: use `impls`.",
  },
  {
    afterNyte: "code def <SYMBOL>...",
    inSkill: "where a symbol is defined, with that line.",
  },
  {
    afterNyte: "code outline <FILE>",
    inSkill: "what a file declares, as `line:column kind name`.",
  },
  {
    afterNyte: "code symbols <QUERY>",
    inSkill:
      "the symbols with the query in their name, when you know part of a name and not its file.",
  },
  {
    afterNyte: "code check [<PATH>...]",
    inSkill:
      "what the language servers find wrong in the files and folders you name, and what the checkers the repository declares find there, such as its linter. Name what you changed and what uses it: with no path the whole repository is checked, which is slow in a large one. One row for each error, then one line that counts the warnings and hints not listed and names who checked. `--severity warning` lists more.",
  },
  {
    afterNyte: "code rename <SYMBOL> <NEW_NAME>",
    inSkill: "renames a symbol in every file.",
  },
  {
    afterNyte:
      "code extract <FILE>:<L>[:<C>]-<L>[:<C>] --to function|method|variable|constant [--name <N>]",
    inSkill:
      "makes whole lines, `price.go:11-13`, or the code from a place to just after its last character, `price.go:11:2-13:3`, into something new that the rest then uses. `--to file` moves whole declarations to a new file. Without `--to`, a range that offers several extractions lists them and takes none: add `--kind`. Without `--name` it is named as `newFunction`.",
  },
  {
    afterNyte: "code inline <FILE>:<L>:<C>",
    inSkill:
      "replaces the call at that place by the function's body, or the use of a variable there by its value, and leaves the declaration. A name path is the declaration, where gopls inlines nothing.",
  },
  {
    afterNyte: "code move <SYMBOL> --to <FILE>",
    inSkill:
      "moves a declaration to a file, which is made when it is not there, with what the declaration needs, and rewrites its uses and their imports. gopls leaves the doc comment in the old file, as the last line says: move that yourself.",
  },
  {
    afterNyte: "code signature <SYMBOL> --remove <P> | --order <P>,<Q>",
    inSkill:
      "removes parameters, or gives every one that stays in its new order, in the function and in every call. A parameter is its name or its number from 1. `--unused` removes the unused parameter at `<FILE>:<L>:<C>`. gopls refuses `--add` and `--results`, and removes a parameter only when the function still builds without it. Rename one with `rename`.",
  },
  {
    afterNyte: "code fix <FILE>:<L>:<C>",
    inSkill:
      "makes the language server's fix for the finding `check` lists at that place. One fix is taken. Several are listed as `quickfix: <title>` and none is taken: add `--title`. `fix <PATH>`, or `fix` alone, makes every fix the language server makes in one go, which for gopls is few. A finding with no fix answers unavailable, as most TypeScript errors do: edit by hand.",
  },
  {
    afterNyte: "code implement <SYMBOL> --interface <I>",
    inSkill:
      "adds a method for each one the interface has and the type lacks, with a body that panics, for you to fill in. Name the interface in full, as `io.Reader`, or short when only one has the name. `--type-argument` gives a generic interface its types, in order. For a TypeScript class that says it implements an interface, leave `--interface` out.",
  },
  {
    afterNyte: "code generate test <SYMBOL>",
    inSkill:
      "writes a table test for the function into the package's test file, with the cases left for you to add, also where a test of that name exists, which then does not build. `generate fill <FILE>:<L>:<C>` writes every field the struct literal there leaves out. gopls has both, and the TypeScript server neither.",
  },
  {
    afterNyte: "code actions <FILE>:<L>:<C>",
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
      "lists from the manifest, go.mod for gopls, each dependency with a newer version, `go.mod:7:2 upgrade <module> <version> to <latest>`, and each known vulnerability in a version in use, with its ID, the version that fixes it and the call that reaches the weak function. It reaches the network. No upgrade listed is partial: gopls is silent when it can't reach the module proxy. `--upgrades` or `--vulnerabilities` lists one kind.",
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
    inSkill:
      "runs the tests of the packages at or under each path with their own runner (go test, vitest, bun test, node --test), the working directory's without one. One row for each failed test, `path:line name: message`, and each build error, then one line of counts. Nothing failed is that line alone. `--run <PATTERN>` runs some, `--full` prints all of a long message, `--cover` adds coverage, and `--uncovered <FILE>` prints the lines no test ran. `no runner for <PATH> and 3 more` counts packages with no tests. Exit codes: 0 nothing failed, 3 a test failed or did not build, 4 partial, as when no test `--run` names ran, 5 unavailable.",
  },
  {
    afterNyte: "profile test <PATH> --bench <PATTERN>",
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
    inSkill:
      "runs the tests of the package at the path, the working directory's without one, under the debug adapter for their language, to the first `--break` they get to or to a panic. Rows start with `at` where it stopped, `from` each caller in the repository, `local` each variable there, `eval` each `--eval`, `out` what the program printed. Then one line, and the program is ended. `--break` and `--eval` may be given again; `--when <EXPR>` and `--hits <N>` stop only where a condition holds, or the Nth time. A value is cut at 120 bytes, an `--eval`'s at 400. Exit codes: 0 stopped, 3 the tests ended and the line was never reached, 4 partial, as for an expression that was not evaluated, 5 unavailable, as for a line with no code, tests that do not build, or a file no adapter that is ready debugs. `nyte debug adapters` lists the adapters and what to install: dlv debugs Go, and js-debug JavaScript and TypeScript under vitest and node, not bun. `nyte debug adapters --install js-debug` fetches it, once.",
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
      "leaves the program as it is, and the last line ends in `kept as <ID>`. `debug continue <ID> [--to <FILE>:<L>]`, `next <ID>`, `step <ID>`, `out <ID>` and `pause <ID>` then move it and print the next stop, with `--eval`. `debug eval <ID> <EXPR>...`, `stack <ID>`, `vars <ID> [<FRAME>]` and `threads <ID>` ask about where it is, `set <ID> <NAME> <VALUE>` sets a variable, `break <ID> <FILE>:<L>` sets a breakpoint, and `stop <ID>` ends it. It also ends with the chat's run or after 10 idle minutes, and a chat keeps 4. If the owner moved it, your next command only says where. Keep it only when one stop won't do. `--eval`, `--when` and `--log` run code in the program, and can change what it does.",
  },
];

const SEARCH = "Use text search for strings, comments and config keys";

const section = (skill: string): string => `# Code by name: \`nyte code\`

A search gives lines, and each then has to be opened. \`nyte code\` in your shell asks the language servers and gives the code itself, for many names in one call:

- \`show <SYMBOL>...\`: whole declarations with their comments. For a function or type you can name, use it in place of finding its line and reading around it.
- \`show <SYMBOL>... --refs\`: also every function that uses them, once, with its signature and the lines around each use, tests included. Use it before you change or remove something. Comments, strings and other symbols of the name are not in it:

    $ nyte code show Cache.Evict --refs
    store/cache.go:88-93 method Cache.Evict
    // Evict drops a key and its file.
    func (c *Cache) Evict(key string) {
    [...]
    api/purge.go:40-131 function purge, uses on 102
    func purge(ctx context.Context, db *DB) error {
    ... 41-98
    	for _, key := range stale {
    		cache.Evict(key)
    [...]
    complete: 1 declaration; 1 use in 1 place

- \`rename <SYMBOL> <NEW_NAME>\`, \`move <SYMBOL> --to <FILE>\`: edit every file.
- \`impls <INTERFACE>\`: what implements it. \`check [<PATH>...]\`: errors.

A symbol is \`Evict\`, \`Cache.Evict\`, \`store/cache.go:Evict\` or \`path:line:column\`. \`complete\` needs no confirming search; \`partial\` names what to search yourself. ${SEARCH}, and read a file whole when it is small or yours to rewrite.

\`nyte test [<PATH>...]\` prints only failed tests, with place and message. \`nyte debug test --run <PATTERN> --break <FILE>:<L> --eval <EXPR>\` prints what a test holds at a line, in place of adding prints. Everything else, as extracting, changing parameters, dependencies and profiles: ${skill}`;

const SKILL = [
  "---",
  "name: nyte-code",
  "description: Reference for nyte code, which asks language servers about symbols, checks and fixes files, refactors and lists dependencies, and for nyte test, nyte profile and nyte debug. The prompt has what it takes to run most of them. Read this for the details.",
  "disable-model-invocation: true",
  "---",
  "",
  "# nyte code, nyte test, nyte profile, nyte debug",
  "",
  "Run them in your shell. For `nyte code` a language server answers, about the repository your working directory is in. Paths you give and paths in rows are relative to your working directory.",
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
  "For a name several symbols share, up to 12, `refs`, `calls` and `show --refs` answer for each apart, under `== <NAME> at <PLACE>`; an interface's method and those that implement it share their uses and are one answer. Any other command fails and lists them: run it again with the path of the one you mean. Lines and columns count from 1, and a tab is one column.",
  "",
  "## Answers",
  "",
  "Rows start with a place, `path:line:column`. `show`, `refs`, `calls`, `impls` and `def` take several symbols: each is answered under `== <SYMBOL>: ` and how its answer ends, and the last line is for all. The last line says how much was checked:",
  "",
  "- `complete: ...`: all of it, and no search need confirm it. For `refs`, `calls` and `rename` that is every file in the repository with the symbol's name in its text. A use under another name, as after an import that renames it, or one built from a string can still be missing.",
  "- `partial: ...; not checked: ...`: the rows are right, and there may be more. Search what the line names yourself, by paths from the top of the repository, before you rely on the list. Where it says `<file> and 3 more`, `--all` names each on a line of its own, `not checked: <file> (<why>)`.",
  "- `unavailable: ...`: nothing was checked or changed. The language server isn't installed, lacks the operation, or refused in its words. Don't run it again: use text search, or make the edit by hand, and say a language server did not check the result.",
  "",
  "At most 100 rows print. The last line says when rows were left out, and `--all` prints them. `--json` prints the full result.",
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
  "A repository may declare checkers, test runners and how its language servers start in `.nyte/code.json`, which is used once its owner trusts the folder. Until then a last line ends in what was left out, and `check` is partial for the checkers not run. Only the owner can trust a folder: say what was left out.",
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
        ? { skills: [skillDir], prompts: [{ id: "skill", order: 85, text: section(skill) }] }
        : {}),
    },
    settings(values) {
      const wanted = values[CODE_SKILL_SETTING] === true;

      if (wanted !== taught) replace(build(wanted));
    },
  });

  return build(false);
}
