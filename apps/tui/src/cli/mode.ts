export interface Mode {
  readonly interactive: boolean;
  readonly ci: boolean;
  readonly browser: boolean;
  /** Which of the three standard streams are attached to a terminal. */
  readonly tty: { readonly stdin: boolean; readonly stdout: boolean; readonly stderr: boolean };
  readonly stdout: Presentation;
  readonly stderr: Presentation;
}

export interface Presentation {
  readonly rich: boolean;
  readonly color: boolean;
}

export interface Terminal {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdin: { readonly isTTY?: boolean };
  readonly stdout: { readonly isTTY?: boolean };
  readonly stderr: { readonly isTTY?: boolean };
}

/**
 * Works out how the program may talk to the person running it.
 *
 * The program is interactive only when stdin and stderr are terminals, it isn't running in CI,
 * and `format` is `"text"`. `"json"` output is never interactive, so it never prompts.
 */
export function resolveMode(terminal: Terminal, format: "text" | "json" = "text"): Mode {
  const variable = terminal.env["CI"];
  const ci = variable !== undefined && variable !== "" && variable !== "0" && variable !== "false";

  const interactive =
    terminal.stdin.isTTY === true && terminal.stderr.isTTY === true && !ci && format !== "json";

  return {
    interactive,
    ci,
    browser:
      interactive &&
      ["SSH_CONNECTION", "SSH_CLIENT", "SSH_TTY"].every(
        (name) => (terminal.env[name] ?? "") === "",
      ),
    tty: {
      stdin: terminal.stdin.isTTY === true,
      stdout: terminal.stdout.isTTY === true,
      stderr: terminal.stderr.isTTY === true,
    },
    stdout: resolvePresentation(terminal.env, terminal.stdout),
    stderr: resolvePresentation(terminal.env, terminal.stderr),
  };
}

function resolvePresentation(
  env: Terminal["env"],
  stream: { readonly isTTY?: boolean },
): Presentation {
  const rich = stream.isTTY === true && env["TERM"] !== "dumb";
  const noColor = env["NO_COLOR"];
  const forceColor = env["FORCE_COLOR"];

  if (noColor !== undefined && noColor !== "") return { rich, color: false };

  if (forceColor !== undefined) {
    return { rich, color: forceColor !== "0" && forceColor !== "false" };
  }

  return { rich, color: rich };
}
