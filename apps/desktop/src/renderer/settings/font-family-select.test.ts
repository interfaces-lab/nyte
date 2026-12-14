import { expect, test } from "vitest";
import { fontSelectGroups } from "./font-family-select.tsx";

const BUILT_IN = [
  { value: "inter", label: "Inter" },
  { value: "system", label: "System UI" },
];

const groups = (families: readonly string[], selected: string | undefined) =>
  fontSelectGroups(
    BUILT_IN,
    families,
    selected,
    (family) => `local:${family}`,
    (selection) => selection,
    "All Fonts",
  ).map((group) => ({ title: group.title, values: group.items.map((item) => item.value) }));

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
