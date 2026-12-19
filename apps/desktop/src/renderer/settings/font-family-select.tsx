import {
  Select,
  SelectContent,
  SelectEmpty,
  SelectFilterProvider,
  SelectGroup,
  SelectGroupLabel,
  SelectItem,
  SelectSearch,
  SelectSeparator,
  SelectStatus,
  SelectTrigger,
  SelectValue,
  useSelectFilter,
} from "@nyte-ai/ui/select";
import { type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { settingsStyles } from "./settings.stylex.ts";

const FONT_LIMIT = 30;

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

/**
 * The font groups whose labels `matches` the search `query`, with empty groups left out. At most
 * `limit` fonts show across all groups, so a long font list stays quick to draw. The `selected`
 * font stays when it matches, even past the limit.
 */
export function matchingFontGroups<T extends string>(
  groups: readonly FontSelectGroup<T>[],
  query: string,
  selected: T,
  matches: (label: string, query: string) => boolean,
  limit: number,
): readonly FontSelectGroup<T>[] {
  const trimmed = query.trim();
  let shown = 0;

  return groups.flatMap((group) => {
    const items = group.items.filter((option) => {
      if (shown >= limit && option.value !== selected) return false;
      if (trimmed !== "" && !matches(option.label, trimmed)) return false;
      if (shown < limit) shown += 1;

      return true;
    });

    return items.length === 0 ? [] : [{ ...group, items }];
  });
}

/**
 * A menu of fonts with a search field, each font drawn in its own face. `loading` shows a status
 * line while the installed fonts are read.
 */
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
  const { contains } = useSelectFilter();
  const options = groups.flatMap((group) => group.items);
  const selected = options.find((option) => option.value === value);
  const shown = matchingFontGroups(groups, search, value, contains, FONT_LIMIT);

  return (
    <SelectFilterProvider filter={null} value={search} onValueChange={setSearch}>
      <Select
        items={options}
        value={value}
        onValueChange={(next) => {
          if (next !== null) onValueChange(next);
        }}
      >
        <SelectTrigger aria-label={label} xstyle={settingsStyles.valueField}>
          <SelectValue>
            <span {...props(styles.preview)} style={{ fontFamily: selected?.fontFamily }}>
              {selected?.label ?? value}
            </span>
          </SelectValue>
        </SelectTrigger>
        <SelectContent
          align="end"
          search={
            <>
              <SelectSearch aria-label="Search fonts" placeholder="Search fonts" />
              <SelectStatus>{loading ? "Loading fonts…" : null}</SelectStatus>
              <SelectEmpty>No fonts match “{search.trim()}”</SelectEmpty>
            </>
          }
        >
          {shown.map((group, index) => (
            <SelectGroup key={group.id}>
              {group.title !== undefined && (
                <>
                  {index > 0 && <SelectSeparator />}
                  <SelectGroupLabel>{group.title}</SelectGroupLabel>
                </>
              )}
              {group.items.map((option) => (
                <SelectItem key={option.value} value={option.value} label={option.label}>
                  <span {...props(styles.preview)} style={{ fontFamily: option.fontFamily }}>
                    {option.label}
                  </span>
                </SelectItem>
              ))}
            </SelectGroup>
          ))}
        </SelectContent>
      </Select>
    </SelectFilterProvider>
  );
}
