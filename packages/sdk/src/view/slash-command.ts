import type { ExtensionsListed as CommandInfo } from "../server/client.ts";

/** A slash command typed in the composer, as {@linkcode parseSlashCommand} reads it. */
export interface ParsedSlashCommand {
  readonly name: string;
  readonly argument: string;
}

/** Reads a draft that starts with a known `/command`, or `undefined`. */
export function parseSlashCommand(
  draft: string,
  commands: readonly CommandInfo[],
): ParsedSlashCommand | undefined {
  const input = draft.trim();

  if (!input.startsWith("/")) return undefined;

  const separator = input.search(/\s/);
  const name = input.slice(1, separator === -1 ? undefined : separator);

  if (name === "" || !commands.some((command) => command.name === name)) return undefined;

  return {
    name,
    argument: separator === -1 ? "" : input.slice(separator).trimStart(),
  };
}
