// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, expect, test } from "vitest";
import { FontFamilySelect, fontSelectGroups, matchingFontGroups } from "./font-family-select.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

const BUILT_IN = [
  { value: "inter", label: "Inter" },
  { value: "system", label: "System UI" },
];

const catalog = (families: readonly string[], selected: string | undefined) =>
  fontSelectGroups(
    BUILT_IN,
    families,
    selected,
    (family) => `local:${family}`,
    (selection) => selection,
    "All Fonts",
  );

const groups = (families: readonly string[], selected: string | undefined) =>
  catalog(families, selected).map((group) => ({
    title: group.title,
    values: group.items.map((item) => item.value),
  }));

const contains = (label: string, query: string) =>
  label.toLocaleLowerCase().includes(query.toLocaleLowerCase());

const matching = (families: readonly string[], query: string, selected: string, limit: number) =>
  matchingFontGroups(catalog(families, undefined), query, selected, contains, limit).map(
    (group) => ({ title: group.title, values: group.items.map((item) => item.value) }),
  );

const FAMILIES = Array.from(
  { length: 200 },
  (_, index) => `Font ${String(index).padStart(3, "0")}`,
);

const mounted: (() => void)[] = [];

beforeAll(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});

afterEach(() => {
  for (const unmount of mounted.splice(0)) unmount();
});

test("installed fonts follow the built-in ones, without a second Inter", () => {
  expect(groups(["Avenir Next", "inter", "Helvetica"], undefined)).toEqual([
    { title: undefined, values: ["inter", "system"] },
    { title: "All Fonts", values: ["local:Avenir Next", "local:Helvetica"] },
  ]);
});

test("a chosen font that is no longer installed stays in the list as the choice", () => {
  expect(groups(["Helvetica"], "Gone Sans")).toEqual([
    { title: undefined, values: ["inter", "system", "local:Gone Sans"] },
    { title: "All Fonts", values: ["local:Helvetica"] },
  ]);
});

test("before the installed fonts load there is one group and no catalog heading", () => {
  expect(groups([], undefined)).toEqual([{ title: undefined, values: ["inter", "system"] }]);
});

test("an empty search shows the first fonts up to the limit, across both groups", () => {
  expect(matching(FAMILIES, "", "inter", 4)).toEqual([
    { title: undefined, values: ["inter", "system"] },
    { title: "All Fonts", values: ["local:Font 000", "local:Font 001"] },
  ]);
});

test("the chosen font past the limit is still shown, after the others in its group", () => {
  expect(matching(FAMILIES, "", "local:Font 150", 4)).toEqual([
    { title: undefined, values: ["inter", "system"] },
    { title: "All Fonts", values: ["local:Font 000", "local:Font 001", "local:Font 150"] },
  ]);
});

test("a search keeps only the matches and drops a group left empty", () => {
  expect(matching(FAMILIES, " font 01 ", "inter", 30)).toEqual([
    {
      title: "All Fonts",
      values: Array.from({ length: 10 }, (_, index) => `local:Font 01${index}`),
    },
  ]);
  expect(matching(FAMILIES, "zzz", "inter", 30)).toEqual([]);
});

test("a chosen font that doesn't match the search is filtered out like the rest", () => {
  expect(matching(FAMILIES, "font 01", "local:Font 150", 3)).toEqual([
    { title: "All Fonts", values: ["local:Font 010", "local:Font 011", "local:Font 012"] },
  ]);
});

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderPicker(value: string, onValueChange: (next: string) => void) {
  const host = document.body.appendChild(document.createElement("div"));
  const view = createRoot(host);

  act(() =>
    view.render(
      <FontFamilySelect<string>
        label="UI font family"
        value={value}
        groups={fontSelectGroups(
          BUILT_IN,
          FAMILIES,
          undefined,
          (family) => `local:${family}`,
          (selection) => selection,
          "All Fonts",
        )}
        loading={false}
        onValueChange={onValueChange}
      />,
    ),
  );
  mounted.push(() => {
    act(() => view.unmount());
    host.remove();
  });
  await settle();

  const trigger = host.querySelector<HTMLElement>('[aria-label="UI font family"]');

  if (trigger === null) throw new Error("no trigger");

  return trigger;
}

function options(): string[] {
  return [...document.querySelectorAll('[role="option"]')].map((option) => option.textContent);
}

function search(): HTMLInputElement {
  const input = document.querySelector<HTMLInputElement>('input[aria-label="Search fonts"]');

  if (input === null) throw new Error("no search field");

  return input;
}

async function typeSearch(query: string): Promise<void> {
  act(() => {
    const input = search();
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, query);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await settle();
}

async function open(trigger: HTMLElement): Promise<void> {
  act(() => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
  });
  await settle();
}

test("the picker shows the chosen font in its trigger and renders a capped list", async () => {
  const trigger = await renderPicker("local:Font 150", () => {});

  expect(trigger.textContent).toBe("Font 150");

  await open(trigger);

  expect(options()).toHaveLength(31);
  expect(options().at(-1)).toBe("Font 150");
  expect(document.activeElement).toBe(search());
});

test("searching narrows the list, and Enter picks the first match", async () => {
  const picked: string[] = [];
  const trigger = await renderPicker("inter", (next) => picked.push(next));

  await open(trigger);
  await typeSearch("font 04");

  expect(options()).toEqual(Array.from({ length: 10 }, (_, index) => `Font 04${index}`));

  act(() => {
    search().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
  await settle();

  expect(picked).toEqual(["local:Font 040"]);
});

test("a search with no matches says so", async () => {
  const trigger = await renderPicker("inter", () => {});

  await open(trigger);
  await typeSearch("zzz");

  expect(options()).toEqual([]);
  expect(document.querySelector('[data-slot="select-empty"]')?.textContent).toContain(
    "No fonts match “zzz”",
  );
});
