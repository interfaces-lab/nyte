import { cpSync, rmSync } from "node:fs";
import { setTimeout } from "node:timers/promises";

console.log("Compiling the server");
await setTimeout(2000);

rmSync(".build/server", { recursive: true, force: true });
cpSync("server", ".build/server", { recursive: true });
