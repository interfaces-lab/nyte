import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import { props } from "@stylexjs/stylex";
import type { ModelsProvider } from "@nyte-ai/sdk/server";
import { useState } from "react";
import type { ReactElement } from "react";
import { providerIcon } from "../models/picker-state.ts";
import { modelsSettingsStyles as styles } from "./providers.stylex.ts";

/**
 * Add Provider: a search over the model providers the owner hasn't added, the suggested ones
 * first. Picking one hands it to the page, which signs in to it in the list.
 */
export function AddProviderDialog({
  open,
  suggested,
  rest,
  describe,
  onOpenChange,
  onAdd,
}: {
  readonly open: boolean;
  readonly suggested: readonly ModelsProvider[];
  readonly rest: readonly ModelsProvider[];
  /** What a suggested provider offers, in a few words. */
  readonly describe: (provider: ModelsProvider) => string | undefined;
  readonly onOpenChange: (open: boolean) => void;
  readonly onAdd: (provider: ModelsProvider) => void;
}): ReactElement {
  const [query, setQuery] = useState("");
  const [previousOpen, setPreviousOpen] = useState(open);

  if (open !== previousOpen) {
    setPreviousOpen(open);
    if (open) setQuery("");
  }

  const needle = query.trim();
  const words = needle.toLowerCase().split(/\s+/);
  const matches = (provider: ModelsProvider): boolean =>
    words.every((word) => `${provider.name} ${provider.id}`.toLowerCase().includes(word));
  const shownSuggested = suggested.filter(matches);
  const shownRest = rest.filter(matches);
  const shown = [...shownSuggested, ...shownRest];

  const group = (heading: string, providers: readonly ModelsProvider[]): ReactElement | false =>
    providers.length > 0 && (
      <Command.Group heading={heading}>
        {providers.map((provider) => {
          const detail = describe(provider);

          return (
            <Command.Item
              key={provider.id}
              value={provider.id}
              leading={<Icon name={providerIcon(provider.id)} size="md" />}
              meta={provider.sign_in.map((method) => method.name).join(" or ")}
              onClick={() => {
                onOpenChange(false);
                onAdd(provider);
              }}
            >
              {provider.name}
              {detail !== undefined && <span {...props(styles.addDetail)}>{detail}</span>}
            </Command.Item>
          );
        })}
      </Command.Group>
    );

  return (
    <Command.Root open={open} onOpenChange={onOpenChange}>
      <Command.Popup
        title="Add a model provider"
        items={shown.map((provider) => provider.id)}
        value={query}
        onValueChange={setQuery}
      >
        <Command.Input aria-label="Search providers" placeholder="Add a provider…" />
        <Command.List aria-label="Providers">
          <Command.Empty>
            {needle === "" ? "Every provider is added." : `No provider matches “${needle}”`}
          </Command.Empty>
          {group("Suggested", shownSuggested)}
          {group(needle === "" ? "All providers" : "Providers", shownRest)}
        </Command.List>
        <Command.Footer />
      </Command.Popup>
    </Command.Root>
  );
}
