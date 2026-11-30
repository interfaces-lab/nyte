import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { findRunningHost, hostSocketPath } from "../src/service/host-endpoint.ts";
import { onEnding } from "../src/lifecycle.ts";

const TUI = fileURLToPath(new URL("..", import.meta.url));

async function live(): Promise<number> {
  if (process.env["NYTE_STORY"] !== undefined) return fromSource();

  const socket = await findRunningHost();

  if (socket === null) {
    throw new Error(`No Nyte host answers on ${hostSocketPath()}. Open the Nyte app, then retry.`);
  }

  process.stderr.write(`attaching to the Nyte host on ${socket}\n`);

  return fromSource();
}

async function fromSource(): Promise<number> {
  const tui = Bun.spawn(
    [
      process.execPath,
      "--preload",
      join(TUI, "dev", "preload.ts"),
      join(TUI, "src", "index.ts"),
      ...process.argv.slice(2),
    ],
    { stdio: ["inherit", "inherit", "inherit"] },
  );

  const stopForwarding = onEnding((ending) => tui.kill(ending));
  const status = await tui.exited;
  stopForwarding();

  return status;
}

try {
  process.exitCode = await live();
} catch (cause) {
  process.stderr.write(`error: ${cause instanceof Error ? cause.message : String(cause)}\n`);
  process.exitCode = 1;
}
