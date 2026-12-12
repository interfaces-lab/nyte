import {
  Autocomplete,
  AutocompleteCollection,
  AutocompleteContent,
  AutocompleteEmpty,
  AutocompleteGroup,
  AutocompleteGroupLabel,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteSeparator,
  AutocompleteStatus,
  AutocompleteTrigger,
} from "@nyte-ai/ui/autocomplete";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { settingsStyles } from "../settings-rows/settings.stylex.ts";

const styles = create({
  preview: {
    fontWeight: type.weightRegular,
  },
});

export interface FontOption<T extends string> {
  readonly value: T;
  readonly label: string;
  readonly fontFamily?: string;
}

interface FontSelectGroup<T extends string> {
  readonly id: "pinned" | "all";
  readonly title?: string;
  readonly items: readonly FontOption<T>[];
}

export function fontSelectGroups<T extends string>(
  builtIn: readonly FontOption<T>[],
  families: readonly string[],
  selectedFamily: string | undefined,
  selectionForFamily: (family: string) => T,
  stack: (selection: T) => string,
  catalogTitle: string,
): readonly FontSelectGroup<T>[] {
  const pinned: FontOption<T>[] = [...builtIn];
  const labels = new Set(pinned.map((option) => option.label.toLocaleLowerCase()));

  const option = (family: string): FontOption<T> => {
    labels.add(family.toLocaleLowerCase());
    const value = selectionForFamily(family);

    return { value, label: family, fontFamily: stack(value) };
  };

  if (
    selectedFamily !== undefined &&
    !labels.has(selectedFamily.toLocaleLowerCase()) &&
    !families.some((family) => family.toLocaleLowerCase() === selectedFamily.toLocaleLowerCase())
  ) {
    pinned.push(option(selectedFamily));
  }

  const installed = families.flatMap((family) =>
    labels.has(family.toLocaleLowerCase()) ? [] : [option(family)],
  );

  if (installed.length === 0) return [{ id: "pinned", items: pinned }];

  return [
    { id: "pinned", items: pinned },
    { id: "all", title: catalogTitle, items: installed },
  ];
}

export function FontFamilySelect<T extends string>({
  label,
  value,
  groups,
  loading,
  onValueChange,
}: {
  readonly label: string;
  readonly value: T;
  readonly groups: readonly FontSelectGroup<T>[];
  readonly loading: boolean;
  readonly onValueChange: (value: T) => void;
}): ReactElement {
  const [search, setSearch] = useState("");
  const selected = groups.flatMap((group) => group.items).find((option) => option.value === value);

  return (
    <Autocomplete
      items={groups}
      limit={30}
      value={selected ?? null}
      inputValue={search}
      autoHighlight
      onValueChange={(option) => {
        if (option !== null) onValueChange(option.value);
      }}
      onInputValueChange={setSearch}
    >
      <AutocompleteTrigger aria-label={label} xstyle={settingsStyles.valueField}>
        <span
          {...props(text.sm, truncate, styles.preview)}
          style={{ fontFamily: selected?.fontFamily }}
        >
          {selected?.label ?? value}
        </span>
      </AutocompleteTrigger>
      <AutocompleteContent
        align="end"
        collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
      >
        <AutocompleteInput aria-label="Search fonts" placeholder="Search fonts" />
        <AutocompleteStatus>{loading ? "Loading fonts…" : null}</AutocompleteStatus>
        <AutocompleteList data-nyte-scrollport>
          {(group: FontSelectGroup<T>, index: number) => (
            <AutocompleteGroup key={group.id} items={group.items}>
              {group.title !== undefined && (
                <>
                  {index > 0 && <AutocompleteSeparator />}
                  <AutocompleteGroupLabel>{group.title}</AutocompleteGroupLabel>
                </>
              )}
              <AutocompleteCollection>
                {(option: FontOption<T>) => (
                  <AutocompleteItem key={option.value} value={option}>
                    <span
                      {...props(text.sm, truncate, styles.preview)}
                      style={{ fontFamily: option.fontFamily }}
                    >
                      {option.label}
                    </span>
                  </AutocompleteItem>
                )}
              </AutocompleteCollection>
            </AutocompleteGroup>
          )}
        </AutocompleteList>
        <AutocompleteEmpty>No fonts match “{search}”</AutocompleteEmpty>
      </AutocompleteContent>
    </Autocomplete>
  );
}
