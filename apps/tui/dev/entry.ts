/// <reference types="vite/client" />
import process from "node:process";
import { mountApp } from "../src/app/mount.ts";
import { CliError, exitCode } from "../src/cli/errors.ts";
import { resolveMode } from "../src/cli/mode.ts";
import { formatError } from "../src/cli/report.ts";
import { parseFlags } from "../src/flags.ts";
import { resolveEndpoint } from "../src/server/endpoint.ts";
import { hot, hotMount, recovered, remount } from "./host.ts";

export async function run(): Promise<number> {
  try {
    const flags = parseFlags(process.argv.slice(2));
    const { runTui } = await import("../src/app/main.tsx");

    return await runTui(flags, resolveEndpoint(flags, process.env), hotMount);
  } catch (cause) {
    const error =
      cause instanceof CliError
        ? cause
        : new CliError("internal_error", cause instanceof Error ? cause.message : String(cause));

    process.stderr.write(`${formatError(error, resolveMode(process).stderr)}\n`);

    return exitCode(error.reason);
  }
}

import.meta.hot?.on("vite:beforeFullReload", () => hot.reset());
import.meta.hot?.on("vite:afterUpdate", recovered);

if (hot.finished === null) {
  hot.mount = mountApp;
  hot.finished = run();
} else remount(mountApp);
