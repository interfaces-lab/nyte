import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { ENGINE_VERSION, FiltersEngine } from "@ghostery/adblocker";
// oxlint-disable-next-line nyte-code/no-cross-package-relative-imports -- repo build scripts share scripts/terminal.mjs without making root a package dependency
import { createTerminal, formatBytes, formatDuration } from "../../../scripts/terminal.mjs";
import { parseFilterLists } from "../src/main/browser/adblock.ts";

const LISTS = [
  "https://easylist.to/easylist/easylist.txt",
  "https://easylist.to/easylist/easyprivacy.txt",
];

const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const output = join(import.meta.dirname, "..", "resources", "adblock.generated.bin");

const force = process.argv.includes("--force");

const term = createTerminal();

async function fresh() {
  try {
    const info = await stat(output);

    if (Date.now() - info.mtimeMs > MAX_AGE_MS) return false;
    FiltersEngine.deserialize(await readFile(output));

    return true;
  } catch {
    return false;
  }
}

if (!force && (await fresh())) {
  term.note("Ad-block lists are current", [["Output", output]]);
} else {
  const spin = term.spinner("Downloading ad-block filter lists");

  try {
    const texts = await Promise.all(
      LISTS.map(async (url) => {
        const response = await fetch(url);

        if (!response.ok) throw new Error(`${url}: ${response.status}`);

        return response.text();
      }),
    );

    spin.update("Compiling ad-block filter engine");
    const engine = parseFilterLists(texts.join("\n"));

    await mkdir(dirname(output), { recursive: true });
    const bytes = engine.serialize();

    await writeFile(output, bytes);
    const elapsed = spin.stop();

    term.done(`Built ad-block filter list (${formatDuration(elapsed)})`, [
      ["Output", output],
      ["Size", formatBytes(bytes.byteLength)],
      ["Engine", String(ENGINE_VERSION)],
    ]);
  } catch (error) {
    spin.stop();
    term.fail(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}
