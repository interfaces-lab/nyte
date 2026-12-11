import type { ExtensionsListed } from "@nyte-ai/sdk/server";

export interface ComposerCommand {
  readonly name: string;
  readonly description: string;
  readonly hint?: string;
  readonly source?: string;
  readonly owner?: string;
  readonly takesText?: boolean;
  readonly completes?: boolean;
}

export function commandFromListed(listed: ExtensionsListed): ComposerCommand {
  return {
    name: listed.name,
    description: listed.description,
    ...(listed.hint === undefined ? {} : { hint: listed.hint }),
    source: listed.source,
    owner: listed.source,
    takesText: listed.hint !== undefined && listed.hint.length > 0,
    completes: false,
  };
}

export interface ParsedPluginCommand {
  readonly name: string;
  readonly argument: string;
}

export function parsePluginCommand(
  draft: string,
  commands: readonly ComposerCommand[],
): ParsedPluginCommand | undefined {
  const input = draft.trim();

  if (!input.startsWith("/")) return undefined;

  const separator = input.search(/\s/u);
  const name = input.slice(1, separator === -1 ? undefined : separator);

  if (name === "" || !commands.some((command) => command.name === name)) return undefined;

  return {
    name,
    argument: separator === -1 ? "" : input.slice(separator).trimStart(),
  };
}
