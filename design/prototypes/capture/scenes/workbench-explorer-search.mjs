// Workspace search in the editor's sidebar, and the Go to file palette.
import { NYTE } from "../sample.mjs";
import { fileTab, status } from "../samples/workbench.mjs";
import { button, field, FOUND, narrow, NONE, option, PALETTE, palette, query, SEARCH, search } from "../samples/workbench-explorer.mjs";

export default [
  {
    ...search("backoff", { streams: { "files.search": { events: FOUND, result: {} } } }),
    name: "search",
    surface: SEARCH,
    actions: {
      "search.query": field("Search workspace"),
      "search.case": button("Match case"),
      "search.word": button("Match whole word"),
      "search.regex": button("Use regular expression"),
      "search.filters": button("Search filters"),
      "search.result": button(/^connect\/socket\.ts, line 17,/u),
    },
  },
  {
    ...search("backoff", { then: narrow, streams: { "files.search": { events: FOUND.slice(1), result: {} } } }),
    name: "search-filters",
    surface: SEARCH,
    actions: { "search.include": field("Files to include"), "search.exclude": field("Files to exclude") },
  },
  { ...search(""), name: "search-idle", surface: SEARCH, doc: "The option buttons show on hover or focus.", actions: {} },
  { ...search("backoff", { watch: { "files.search": undefined } }), name: "search-searching", surface: SEARCH, actions: {} },
  { ...search("billing", { streams: { "files.search": { events: [], result: {} } } }), name: "search-no-match", surface: SEARCH, actions: {} },
  { ...search("backoff", { streams: { "files.search": { events: FOUND, result: { truncated: true } } } }), name: "search-limited", surface: SEARCH, actions: {} },
  { ...search("backoff(", { streams: { "files.search": { fails: "error parsing regexp: missing closing ): `backoff(`" } } }), name: "search-error", surface: SEARCH, actions: {} },
  {
    ...palette("Meta+p"),
    name: "file-palette",
    surface: PALETTE,
    actions: { "palette.query": query, "palette.file": option(/^dial\.ts/u) },
  },
  { ...palette("Meta+p", "back"), name: "file-palette-filtered", surface: PALETTE, actions: {} },
  { ...palette("Meta+p", undefined, { ...NONE, watch: { "files.watch": undefined }, call: { "files.list": undefined } }), name: "file-palette-loading", surface: PALETTE, actions: {} },
  { ...palette("Meta+p", undefined, { ...NONE, streams: { "files.watch": { fails: "permission denied" } }, call: { "files.list": undefined } }), name: "file-palette-error", surface: PALETTE, actions: {} },
  { ...palette("Meta+p", undefined, { ...NONE, watch: { "files.watch": { cursor: "12", root: NYTE, files: [] }, "git.watch": status({ files: [] }) }, call: { "files.list": { files: [] } } }), name: "file-palette-empty-folder", surface: PALETTE, actions: {} },
  { ...palette("Meta+p", "billing"), name: "file-palette-no-match", surface: PALETTE, actions: { "palette.clear": (page) => page.getByRole("dialog").getByRole("button", { name: "Clear Search" }) } },
  { ...palette("Control+g"), name: "file-palette-line", surface: PALETTE, actions: {} },
  { ...palette("Control+g", ":38:11"), name: "file-palette-line-typed", surface: PALETTE, actions: { "palette.line": option(/^Go to line 38/u) } },
  { ...palette("Control+g", undefined, NONE), name: "file-palette-line-no-file", surface: PALETTE, actions: {} },
  { ...palette("Meta+Shift+o"), name: "file-palette-symbol", surface: PALETTE, actions: { "palette.symbol": option(/^keepSocket/u) } },
  { ...palette("Meta+Shift+o", undefined, NONE), name: "file-palette-symbol-no-file", surface: PALETTE, actions: {} },
  { ...palette("Meta+Shift+o", undefined, { tabs: [fileTab("package.json")] }), name: "file-palette-symbol-empty", surface: PALETTE, actions: {} },
];
