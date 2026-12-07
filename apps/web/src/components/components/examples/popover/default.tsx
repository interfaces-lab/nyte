import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteSeparator,
  AutocompleteStatus,
} from "@nyte-ai/ui/autocomplete";
import { Button } from "@nyte-ai/ui/button";
import { Popover } from "@nyte-ai/ui/popover";
import { menu } from "@nyte-ai/ui/styles/schema.stylex";
import { create } from "@stylexjs/stylex";
import { useState } from "react";

const BRANCHES = ["main", "feat/design-system", "fix/menu-alignment", "chore/tokens"];

export function Component() {
  const [open, setOpen] = useState(false);
  const [branch, setBranch] = useState("main");
  const [search, setSearch] = useState("");

  const query = search.trim().toLowerCase();
  const matches = BRANCHES.filter((name) => name.toLowerCase().includes(query));

  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSearch("");
      }}
    >
      <Popover.Trigger
        render={
          <Button variant="outline" icon="git-branch" iconEnd="chevron-down">
            {branch}
          </Button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner align="start" sideOffset={4}>
          <Popover.Popup aria-label="Branches" xstyle={styles.popup}>
            <Autocomplete
              inline
              open
              autoHighlight
              items={matches}
              filter={null}
              value={branch}
              inputValue={search}
              onInputValueChange={(next, { reason }) => {
                if (reason !== "item-press") setSearch(next);
              }}
              onValueChange={(next) => {
                if (next === null) return;
                setBranch(next);
                setOpen(false);
              }}
            >
              <AutocompleteInput
                variant="inline"
                aria-label="Search branches"
                placeholder="Switch branch…"
              />
              <AutocompleteSeparator />
              {matches.length === 0 && (
                <AutocompleteStatus>No matching branches</AutocompleteStatus>
              )}
              <AutocompleteList variant="inline">
                {(name: string) => (
                  <AutocompleteItem key={name} variant="inline" value={name}>
                    {name}
                  </AutocompleteItem>
                )}
              </AutocompleteList>
            </Autocomplete>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const styles = create({
  popup: {
    display: "flex",
    flexDirection: "column",
    width: `min(${menu.modelWidth}, var(--available-width))`,
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
    padding: menu.padding,
    overflowY: "clip",
  },
});
