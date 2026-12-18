import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";

const packageRoot = join(import.meta.dirname, "..");

const files = await Array.fromAsync(glob("dist/**/*.{js,d.ts,css}", { cwd: packageRoot }));

const found = [];

for (const file of files) {
  if (/central-icons|CentralIcon/.test(await readFile(join(packageRoot, file), "utf8"))) {
    found.push(file);
  }
}

if (found.length > 0) {
  const list = found.map((file) => `  ${file}\n`).join("");

  process.stderr.write(
    `Central Icons need a licence and can't ship in @nyte-ai/ui, but these files use them:\n${list}Build with pnpm build:publish, which sets NYTE_ICONS=lucide.\n`,
  );
  process.exitCode = 1;
}
