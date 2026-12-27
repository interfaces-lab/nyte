import { existsSync } from "node:fs";
import { setTimeout as pause } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const HOST_MS = 900;
const built = "out/sidebar/draft-row.js";

if (!existsSync(built)) {
  console.error("There is no build in out/. Run pnpm build first.");
  process.exit(1);
}

const { draftIndicator } = await import(pathToFileURL(built).href);
const draft = { id: "a", status: "starting" };
const sent = performance.now();
let row;
const host = pause(HOST_MS).then(() => (row = { draftId: "a" }));

while (draftIndicator(draft, row) !== "working") await pause(1);
console.log(`Sent draft shown as working after ${Math.round(performance.now() - sent)} ms`);
await host;
