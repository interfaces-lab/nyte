import type { ExtensionsCommandOption, ExtensionsListed } from "@nyte-ai/sdk/server";

export interface ComposerCommand {
  readonly name: string;
  readonly description: string;
  readonly hint?: string;
  readonly source?: string;
  readonly owner?: string;
  readonly takesText?: boolean;
  readonly completes?: boolean;
  readonly options?: readonly ExtensionsCommandOption[];
}

export function commandFromListed(listed: ExtensionsListed): ComposerCommand {
  return {
    name: listed.name,
    description: listed.description,
    ...(listed.hint === undefined ? {} : { hint: listed.hint }),
    source: listed.source,
    owner: listed.source,
    takesText: listed.takes_text ?? Boolean(listed.hint || listed.completes),
    completes: listed.completes ?? false,
    ...(listed.options === undefined ? {} : { options: listed.options }),
  };
}

export function commandOptions(
  commands: readonly ComposerCommand[],
  name: string,
  prefix: string,
): readonly ExtensionsCommandOption[] | undefined {
  const query = prefix.toLowerCase();
  return commands
    .find((command) => command.name === name)
    ?.options?.filter(
      ({ value, label }) =>
        value.toLowerCase().startsWith(query) || label.toLowerCase().startsWith(query),
    );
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
