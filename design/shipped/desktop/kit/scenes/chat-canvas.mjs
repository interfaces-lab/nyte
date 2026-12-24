import { at, bench, button, call, going, messages, open, openBench, PROMPT, RETRY_ROW, RUNNING, STEPS, thread, turn } from "../samples/chat.mjs";

const settle = (page, ms = 1200) => page.waitForTimeout(ms);
/** Compiled as the server compiles a canvas: a module that takes React and the kit from the page. */
const module = (names, body, setup = "") => `const { jsxRuntime: { jsx, jsxs }, kit } = globalThis.__nyteCanvas;\nconst { ${names} } = kit;\n${setup}\nexport default function Canvas() {\n${body}\n}\n`;

const WAITS = module(
  "Stack, Grid, Stat, Text, BarChart, Tabs, FileLink, useCanvasState",
  `  const [most, setMost] = useCanvasState("most", "30");
  const cap = Number(most) * 1000;
  const waits = [1, 2, 3, 4, 5, 6, 7, 8].map((tries) => ({ tries: String(tries), wait: Math.min(250 * 2 ** (tries - 1), cap) / 1000 }));
  const total = waits.reduce((sum, one) => sum + one.wait, 0);
  return jsxs(Stack, { gap: 4, children: [
    jsxs(Grid, { columns: 3, gap: 4, children: [
      jsx(Stat, { label: "First wait", value: "250 ms" }),
      jsx(Stat, { label: "Longest wait", value: most + " s" }),
      jsx(Stat, { label: "Eight tries take", value: total.toFixed(1) + " s" }),
    ] }),
    jsx(Tabs.Root, { value: most, onValueChange: setMost, children: jsx(Tabs.List, { children: ["10", "30", "60"].map((value) => jsx(Tabs.Tab, { value, children: value + " s" }, value)) }) }),
    jsx(BarChart, { data: waits, keys: ["wait"], indexBy: "tries", valueFormat: (n) => n + " s" }),
    jsxs(Text, { size: "sm", tone: "secondary", children: ["Timing from ", jsx(FileLink, { path: "packages/sdk/src/connect/backoff.ts", line: 12 })] }),
  ] });`,
);
const BROKEN = module("Stack", "  const waits = undefined;\n  return jsx(Stack, { children: waits.map((one) => one) });");
const SWITCH = module(
  "Stack, Stat, Grid",
  `  return jsxs(Grid, { columns: 3, gap: 4, children: [jsx(Stat, { label: "Tries before", value: "2,400", detail: "a minute" }), jsx(Stat, { label: "Tries after", value: "3", detail: "a minute" }), jsx(Stat, { label: "Back after wake", value: "0.3 s" })] });`,
);

const TITLE = "Waits between tries";
const drawn = (rest) => ({ canvas: "cv_waits", version: 1, latest: 1, call: "draw", title: TITLE, runtime: 3, height: 430, code: WAITS, ...rest });
const view = ({ code: _code, state: _state, ...rest }) => rest;
const DRAW = call("draw", 74, "canvas_render", "render", { title: TITLE, source: "" }, { tool: { kind: "render", title: "Render a canvas" }, text: "" });
const TWICE = [DRAW, { ...DRAW, key: "call:draw2", entry: "entry_draw2", result: "result_draw2", created_at: at(90), started_at: at(90), ended_at: at(91) }];
const SAID = "The first four tries take under four seconds together. After that each one waits longer, up to 30 s.";
const chart = ({ shown = drawn(), steps = [...STEPS.slice(0, 5), DRAW], views, reads, watch = {}, call: calls = {}, ...rest } = {}) =>
  thread({
    turns: [turn("retry", 16, `${PROMPT} Chart the waits.`, SAID)],
    steps,
    height: 900,
    pictures: ["iframe"],
    ...rest,
    watch: { "canvas.watch": { canvases: (views ?? [shown]).map(view) }, ...watch },
    call: { "canvas.read": reads ?? shown, "canvas.state": {}, "canvas.report": {}, ...calls },
  });
const FENCE = "Waking the laptop with three windows open:\n\n```ui\n<Grid columns={3} gap={4}>\n  <Stat label=\"Tries before\" value=\"2,400\" detail=\"a minute\" />\n  <Stat label=\"Tries after\" value=\"3\" detail=\"a minute\" />\n  <Stat label=\"Back after wake\" value=\"0.3 s\" />\n</Grid>\n```\n\nThe second window no longer adds its own.";
const island = (rest) => ({ canvas: "cv_island", version: 1, latest: 1, call: "reply_retry#0", title: "", runtime: 3, height: 80, code: SWITCH, ...rest });
const inside = (shown, rest) => chart({ shown, steps: STEPS, height: 800, turns: [turn("retry", 16, PROMPT, FENCE)], ...rest });

const canvas = (scene) => ({ surface: "desktop-chat/Canvas", ...scene });
const frame = (page) => page.frameLocator("iframe");
const tab = (scene) => ({ surface: "desktop-chat/Canvas tab", ...scene });
const TAB = { id: "canvas_1", kind: "canvas", refs: { chat: RETRY_ROW.id }, state: { canvas: "cv_waits", version: 1 } };
const pinned = ({ watch = {}, ...rest } = {}) => chart({ watch: { "desks.watch": bench(RETRY_ROW, TAB), ...watch }, ...rest });

export default [
  // Canvas
  {
    ...chart(),
    ...canvas({
      name: "canvas",
      doc: "The canvas keeps what is picked in it.",
      steps: settle,
      actions: {
        "canvas.pin": button("Pin in Workbench"),
        "canvas.open-link": (page) => frame(page).getByText("backoff.ts", { exact: false }).first(),
        "canvas.change-state": (page) => frame(page).getByRole("tab", { name: "10 s" }),
      },
    }),
  },
  {
    ...chart({ steps: [...STEPS.slice(0, 5), ...TWICE], views: [drawn({ latest: 2 }), drawn({ version: 2, latest: 2, call: "draw2" })], reads: drawn({ version: 2, latest: 2, call: "draw2" }) }),
    ...canvas({ name: "canvas-superseded", doc: "An older version gives way to one line.", steps: settle }),
  },
  {
    ...chart({ turns: [open("retry", 1, `${PROMPT} Chart the waits.`)], run: RUNNING, steps: [...STEPS.slice(0, 5), going(DRAW)], views: [], watch: { "canvas.watch": { canvases: [], drafts: [{ run: "run_retry", call: "draw", title: TITLE, code: WAITS, runtime: 3, height: 430 }] } }, height: 1140 }),
    ...canvas({ name: "canvas-drafting", doc: "Drawn as the agent writes it. What is picked in it is not kept yet.", steps: settle }),
  },
  { ...chart({ call: { "canvas.read": undefined } }), ...canvas({ name: "canvas-loading", doc: "Its space is held while it loads." }) },
  { ...chart({ reads: { error: "The canvas is gone." } }), ...canvas({ name: "canvas-missing" }) },
  { ...chart({ shown: drawn({ runtime: 99 }) }), ...canvas({ name: "canvas-too-new" }) },
  { ...chart({ shown: drawn({ code: BROKEN, height: 120 }) }), ...canvas({ name: "canvas-render-error", steps: settle }) },
  { ...inside(island()), ...canvas({ name: "canvas-inline", doc: "In a reply it has no title and no pin.", steps: settle }) },
  { ...inside(island({ error: "Stat is not defined" })), ...canvas({ name: "canvas-inline-failed", steps: async (page) => { await settle(page, 600); await messages(page).locator("pre").hover(); await settle(page, 300); }, actions: { "canvas.copy-source": button("Copy tsx code block") } }) },

  // Canvas tab
  {
    ...pinned(),
    ...tab({
      name: "canvas-tab",
      doc: "The panel opens web links only. A file the canvas links does nothing here.",
      steps: async (page) => { await openBench(page); await settle(page); },
      actions: { "canvas-tab.body": (page) => page.frameLocator("iframe >> nth=-1").getByRole("tab", { name: "10 s" }), "canvas-tab.open-link": (page) => page.frameLocator("iframe >> nth=-1").getByText("backoff.ts", { exact: false }).first() },
    }),
  },
  { ...pinned({ reads: { error: "The canvas is gone." } }), ...tab({ name: "canvas-tab-missing", steps: async (page) => { await openBench(page); await settle(page); } }) },
  { ...pinned({ shown: drawn({ runtime: 99 }) }), ...tab({ name: "canvas-tab-too-new", steps: async (page) => { await openBench(page); await settle(page); } }) },
  { ...pinned({ shown: drawn({ code: BROKEN, height: 120 }) }), ...tab({ name: "canvas-tab-render-error", steps: async (page) => { await openBench(page); await settle(page); } }) },
];
