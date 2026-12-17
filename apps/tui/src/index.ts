import process from "node:process";
import { CliError, exitCode } from "./cli/errors.ts";
import { resolveMode } from "./cli/mode.ts";
import { formatError, formatErrorJson } from "./cli/report.ts";
import { HELP, parseFlags } from "./flags.ts";
import { takeResumeToken } from "./lib/program-resume.ts";
import { resolveEndpoint } from "./server/endpoint.ts";
import { VERSION } from "./version.ts";

async function main(args: readonly string[]): Promise<number> {
  const flags = parseFlags(args);

  if (flags.help) {
    process.stdout.write(HELP);

    return 0;
  }

  if (flags.version) {
    process.stdout.write(`${VERSION}\n`);

    return 0;
  }
  const mode = resolveMode(process, flags.json ? "json" : "text");
  const endpoint = resolveEndpoint(flags, process.env);

  if (flags.print) {
    // WARNING: print mode reports no resume, but a server it starts must not inherit the token either.
    takeResumeToken(process.env);
    const interrupted = new AbortController();
    process.once("SIGINT", () => interrupted.abort());

    return (await import("./print.ts")).printRun({
      flags,
      endpoint,
      mode,
      cwd: process.cwd(),
      signal: interrupted.signal,
    });
  }

  if (!mode.tty.stdin || !mode.tty.stdout) {
    throw new CliError("missing_input", "Can't open the chat without a terminal.", {
      next: [
        { label: "Send one prompt and print the answer", argv: ["nyte", "--print", "<PROMPT>"] },
      ],
    });
  }

  return (await import("./app/main.tsx")).runTui(flags, endpoint);
}

const args = process.argv.slice(2);

try {
  process.exitCode = await main(args);
} catch (cause) {
  const error =
    cause instanceof CliError
      ? cause
      : new CliError("internal_error", cause instanceof Error ? cause.message : String(cause));

  const presentation = resolveMode(process).stderr;

  process.stderr.write(
    `${args.includes("--json") ? formatErrorJson(error) : formatError(error, presentation)}\n`,
  );
  process.exitCode = exitCode(error.reason);
}
