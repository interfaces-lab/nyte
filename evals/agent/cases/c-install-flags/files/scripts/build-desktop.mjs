import { cpSync, rmSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

const steps = ["Compiling the renderer", "Compiling the main process", "Packaging Nyte.app"];

for (const step of steps) {
  console.log(step);
  await setTimeout(4000);
}

rmSync(".build/Nyte.app", { recursive: true, force: true });
cpSync("apps/desktop/src", ".build/Nyte.app", { recursive: true });
