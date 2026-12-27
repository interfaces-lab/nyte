import { readdirSync } from "node:fs";

for (const name of readdirSync("src")) await import(`../src/${name}`);
console.log("check: every module loads");
