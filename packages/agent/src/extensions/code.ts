import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Extension } from "@nyte-ai/sdk/server";

/** The switch that takes the skill, and every word about it, out of each agent's prompt. */
export const CODE_SKILL_SETTING = "code.skill";

/** The ID the server gives the prompt section that teaches an agent the command. */
export const CODE_SKILL_SECTION = "code/skill";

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

const SKILL = `---
name: nyte-code
description: Which command of nyte code, nyte test, nyte profile and nyte debug to choose, and how to read its last line.
disable-model-invocation: true
---

# nyte code, nyte test, nyte profile, nyte debug

This is to choose a command. \`--help\` after it has its options, its rows and its exit codes. Paths are relative to your working directory. ${SEARCH}, and for file names.

## Read

- \`nyte code show <SYMBOL>...\`: the code. \`--refs\`: also the code around every use.
- \`nyte code refs <SYMBOL>...\`: the line of every use. \`calls\`: of every call, with the function it is in, or with \`--callees\` what the function calls.
- \`nyte code impls <SYMBOL>...\`: what implements an interface or its method. \`types <SYMBOL>\`: the types above and below one, not for TypeScript.
- \`nyte code def <SYMBOL>...\`: where it is defined. \`outline <FILE>\`: what a file declares. \`symbols <QUERY>\`: by part of a name.

## Check

- \`nyte code check [<PATH>...]\`: errors, from language servers and the repository's own linters. Name what you changed and what uses it.
- \`nyte test [<PATH>...]\`: the tests that failed. \`--run <PATTERN>\` runs some, and \`--uncovered <FILE>\` prints the lines none ran.
- \`nyte debug test --run <PATTERN> --break <FILE>:<L> --eval <EXPR>\`: what a test holds at a line. \`--log '<FILE>:<L>=x is {x}'\` prints at every run of it. \`debug run <PROGRAM>\`: the same for a program. \`--keep\` leaves it stopped, to step through, when one stop won't do. \`debug adapters\`: what can be debugged, and what to install.
- \`nyte profile test <PATH> --bench <PATTERN>\`: where time or memory went. \`profile top|peek|lines <ID>\` asks that profile again.

## Edit

These edit every file that needs it, print \`path: N edits\` for each, and check nothing: run \`check\` after. \`--plan\` prints the diff and changes nothing. \`actions\` and \`deps\` only list.

- \`nyte code rename <SYMBOL> <NEW_NAME>\`, \`move <SYMBOL> --to <FILE>\`, \`signature <SYMBOL> --remove <P>\` or \`--order <P>,<Q>\`
- \`nyte code extract <FILE>:<L>-<L> --to function|method|variable|constant|file --name <N>\`, \`inline <FILE>:<L>:<C>\`
- \`nyte code implement <SYMBOL> --interface <I>\`: the methods a type lacks. \`generate test|fill\`: a test, or a literal's fields.
- \`nyte code fix <FILE>:<L>:<C>\`: what \`check\` found there. \`format\`, \`imports\`: whole files.
- \`nyte code actions <FILE>:<L>:<C>\`: what else is offered there. \`act\` does one, by its \`--kind\`.
- \`nyte code deps\`: upgrades and known vulnerabilities. \`upgrade <MODULE> <VERSION>\`, \`tidy\`: edit the manifest.

TypeScript's language server has \`rename\`, \`format\`, \`imports\`, \`implement\`, and \`fix\` for some errors. \`nyte code status\` says what each server lacks, and what to install.

## The last line

- \`complete\`: all of it was checked, and no search need confirm it. For uses that is every file with the name in its text: one under another name, as after an import that renames it, or built from a string can be missing.
- \`partial\`: the rows are right, and there may be more. Search what it names yourself, by paths from the top of the repository. An edit that is partial changed nothing: \`--partial\` makes it anyway.
- \`unavailable\`: nothing was checked or changed, for the reason it gives. It may name an option to add. Otherwise don't run it again: search text or edit by hand, and say that no language server checked it.

It also says when rows were left out, which \`--all\` prints, and when \`.nyte/code.json\` was not used, because the owner has not trusted the folder: say so, since only the owner can.

## Symbols

\`report\`, \`env.report\`, \`server/cli/cli.go:env.report\`, or a place its name is written, \`server/cli/cli.go:75:9\`. For a name several symbols share, \`show\`, \`refs\` and \`calls\` answer for each apart. Any other command lists them and does nothing: give the file with the name.
`;

/**
 * Teaches agents the `nyte code`, `nyte test`, `nyte profile` and `nyte debug` commands: one prompt section that
 * is enough to run the main ones, and a skill to choose among all of them. The commands' own help is their
 * reference. Both are registered only while the owner's switch is on, so the extension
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
            "Agents are told of nyte code, which asks language servers about symbols, checks files and refactors, of nyte test, nyte profile and nyte debug, and of the skill that lists them all. When off, nothing about them is added to a prompt.",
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
