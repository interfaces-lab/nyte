import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Extension } from "@nyte-ai/sdk/server";

const SKILL = `---
name: nyte-code
description: Code with nyte code, nyte test and nyte debug.
disable-model-invocation: true
---

# Nyte code

Do this task with these commands, not with grep, \`cat\` and the test runner. A \`<SYMBOL>\` is \`Evict\`, \`Cache.Evict\` or \`store/cache.go:Evict\`.

1. To read code: \`nyte code show <SYMBOL>...\`, several at once.
2. Before you change one: \`nyte code show <SYMBOL>... --refs\`. Read every use.
3. Rename: \`nyte code rename <SYMBOL> <NAME>\`. Move: \`nyte code move <SYMBOL> --to <FILE>\`, files: \`nyte code relocate <PATH> <TO>\`. Drop a parameter: \`nyte code signature <SYMBOL> --remove <NAME>\`.
4. After you edit, even if it builds: \`nyte code check <PATH>...\` and \`nyte test <PATH>...\`. Fix what they print.
5. When a test fails and the code doesn't say why: \`nyte debug test <FOLDER> --run <TEST> --break <FILE>:<LINE> --eval <EXPR>\`.

Read each answer to its last line, without \`head\`. \`complete\`: don't search to confirm. \`partial\`: search only for what it names. \`unavailable\`: search or edit by hand, and say so.

Use text search for strings, comments, config and names you don't know. For any other command: \`nyte code --help\`. Give this file's path to any agent you start.
`;

/** The skill an owner calls to have an agent work with the code engine. No prompt says more of the engine than the skill's name. */
export function codeExtension(skillDir: string): Extension {
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(join(skillDir, "SKILL.md"), SKILL);

  return {
    manifest: {
      name: "code",
      title: "Code",
      description: "A skill that has an agent work with nyte code, nyte test and nyte debug.",
      skills: [skillDir],
    },
  };
}
