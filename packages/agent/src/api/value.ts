import { execFile } from "node:child_process";

const TOKEN = /\$\$|\$!|\$\{([A-Za-z_][A-Za-z0-9_]*)\}|\$([A-Za-z_][A-Za-z0-9_]*)/gu;

const COMMAND_TIMEOUT_MS = 10_000;

/**
 * Resolves an `apiKey` or a header value of `models.json` the way Pi does: a leading `!` runs the
 * rest as a shell command and takes what it prints, `$NAME` and `${NAME}` read environment
 * variables, `$$` and `$!` are a literal `$` and `!`, and anything else is literal. A command runs
 * each time the value is needed, so a key it prints is never kept. Resolves undefined when the
 * result is empty.
 */
export async function resolveValue(
  value: string,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<string | undefined> {
  if (value.startsWith("!")) {
    const printed = (await run(value.slice(1), env, signal)).trim();

    return printed === "" ? undefined : printed;
  }

  const resolved = value.replaceAll(TOKEN, (token, braced?: string, bare?: string) => {
    if (token === "$$") return "$";
    if (token === "$!") return "!";

    return env[braced ?? bare ?? ""] ?? "";
  });

  return resolved === "" ? undefined : resolved;
}

/** Resolves each header's value, leaving out a header that resolves to nothing. */
export async function resolveHeaders(
  headers: Readonly<Record<string, string>> | undefined,
  env: NodeJS.ProcessEnv,
  signal: AbortSignal,
): Promise<Record<string, string>> {
  const resolved: Record<string, string> = {};

  for (const [name, value] of Object.entries(headers ?? {})) {
    const header = await resolveValue(value, env, signal);

    if (header !== undefined) resolved[name] = header;
  }

  return resolved;
}

function run(command: string, env: NodeJS.ProcessEnv, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      "/bin/sh",
      ["-c", command],
      { env, signal, timeout: COMMAND_TIMEOUT_MS, maxBuffer: 1024 * 1024 },
      (error, stdout) => {
        // WARNING: Neither the command nor what it printed goes into the error: either can hold a key.
        if (error === null) resolve(stdout);
        else reject(new Error("A command in models.json failed, so its value couldn't be read."));
      },
    );
  });
}
