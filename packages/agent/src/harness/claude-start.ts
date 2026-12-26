import { spawn } from "node:child_process";
import type { Options } from "@anthropic-ai/claude-agent-sdk";

/** Has the SDK start Claude Code. Only a script that comes with its interpreter is started here, since the SDK would leave that one to the PATH. */
export function startWith(
  command: readonly string[],
  onStderr: (text: string) => void,
): Pick<Options, "pathToClaudeCodeExecutable" | "spawnClaudeCodeProcess"> {
  const program = command.at(-1) ?? "claude";
  const [interpreter, ...before] = command;

  if (interpreter === undefined || command.length === 1) {
    return { pathToClaudeCodeExecutable: program };
  }

  return {
    pathToClaudeCodeExecutable: program,
    spawnClaudeCodeProcess({ args, cwd, env, signal }) {
      // WARNING: the SDK puts a script whose ending it knows among the arguments, after options for node.
      const own = args.slice(args.indexOf(program) + 1);
      const child = spawn(interpreter, [...before, ...own], { cwd, env, signal });

      child.stderr.setEncoding("utf8").on("data", onStderr);

      return child;
    },
  };
}
