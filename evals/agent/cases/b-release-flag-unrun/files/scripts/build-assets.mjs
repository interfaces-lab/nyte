import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const target = resolve(process.argv[2] ?? ".cache/desktop-assets");

mkdirSync(target, { recursive: true });
writeFileSync(join(target, "adblock.generated.bin"), Buffer.alloc(64 * 1024, 7));
writeFileSync(join(target, "canvas-shell.js"), "export const shell = true;\n");
process.stdout.write(`assets: wrote ${target}\n`);
