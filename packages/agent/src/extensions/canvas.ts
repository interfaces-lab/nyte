import type { ApiJSONObject, Extension } from "@nyte-ai/sdk/server";

const str = { type: "string" };
const SOURCE_LIMIT = 65_536;
const RENDER_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["title", "source"],
  properties: {
    title: { ...str, minLength: 1, maxLength: 120, description: "Shown above the canvas." },
    source: { ...str, maxLength: SOURCE_LIMIT, description: "main.tsx, the entry module." },
    files: {
      type: "object",
      additionalProperties: { ...str, maxLength: SOURCE_LIMIT },
      description: "Other modules by path (`chart.tsx`), imported as `./chart`.",
    },
    canvas: { ...str, description: "The id of a canvas to replace in place." },
    height: { type: "integer", minimum: 80, maximum: 2000, description: "Initial height in px." },
  },
};

const KIT_GUIDE = [
  'Layout: Stack {direction, gap 0-6, align, justify, wrap}, Grid {columns | "auto", minWidth, gap}, Card {title, description, padding}, Section {title, description}, Panes {areas: string[], rows} with Pane {area, title, height}, Divider',
  'Text: Heading {level}, Text {size, tone: "primary" | "secondary" | "tertiary", weight, mono}, Code {block}, FileLink {path, line}, Badge {tone}, Callout {tone, title}, Kbd {keys}, Icon {name, size}',
  "Facts: Stat {label, value, detail, delta, trend: number[]}, KeyValue {items: {label, value}[]}, Table {columns: {key, label, align}[], rows: {[key]: node}[]}, Meter {value, max, label}, Delta {value}, DiffStat {added, removed}, Steps {items: {title, body, status}[]}, Tracker {label, data: {tone, label}[]}",
  'Charts; yFormat, valueFormat and format are functions (n) => string that carry units: LineChart {series: {id, data: {x, y}[]}[], yFormat, area}, BarChart {data: object[], keys: string[], indexBy, layout: "vertical" | "horizontal", mode: "grouped" | "stacked", valueFormat}, PieChart {data: {id, value}[], donut} for up to 5 parts, BarList {data: {label, value}[], format}, StackedBars {label, series: {key, label, tint}[], buckets: {key, label, values}[], format}, Sparkline {values}',
  "Controls: Button, Tabs, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, ToggleGroup, Toggle, Switch, Checkbox, Slider, Tooltip, TooltipTrigger, TooltipContent, Collapsible, Spinner. useNivoTheme() gives a @nivo chart its {theme, colors}; useColorScheme()",
  'Other tone props: "neutral" | "info" | "success" | "warning" | "danger". tint: a colour name such as "blue" or "green".',
  'Icon names are the app\'s icon set in kebab-case, such as "git-branch", "warning" or "circle-check"; a name it lacks logs the closest ones to the console.',
].join("\n");

const CANVAS_DESCRIPTION = [
  "Show the user a chart, table, dashboard or diagram inline in the chat.",
  "`source` is a TSX module whose default export is a React component; split a large one into `files`. Imports: `react`, `react-dom` (createPortal, flushSync), `nyte/canvas`, your own files and `three`, `d3-*`, `recharts`, `@nivo/*`. No network.",
  "It is 808 px wide, 358 on a phone, and grows to 2000 px tall; give an SVG or a @nivo chart's box a fixed pixel height. Take every colour, font and space from the kit, never a literal value.",
  "`nyte/canvas`:",
  KIT_GUIDE,
  "Answers with the canvas's id; pass it as `canvas` to replace that canvas in place. What fails to compile or render comes back as the call's error, for you to fix.",
].join("\n");

function parseRenderInput(input: ApiJSONObject) {
  const fail = () => new Error("The input doesn't fit canvas_render.");
  const { title, source, files: raw, height, canvas } = input;
  if (Object.keys(input).some((k) => !Object.hasOwn(RENDER_INPUT.properties, k))) throw fail();
  if (typeof title !== "string" || title === "" || title.length > 120) throw fail();
  if (typeof source !== "string" || source.length > SOURCE_LIMIT) throw fail();
  if (canvas !== undefined && typeof canvas !== "string") throw fail();
  if (height !== undefined) {
    if (typeof height !== "number" || !Number.isInteger(height)) throw fail();
    if (height < 80 || height > 2000) throw fail();
  }
  if (raw === undefined) return { title, source, height, canvas };
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) throw fail();
  const files: Record<string, string> = {};
  for (const [path, code] of Object.entries(raw)) {
    if (typeof code !== "string" || code.length > SOURCE_LIMIT) throw fail();
    files[path] = code;
  }
  return { title, source, files, height, canvas };
}

export const canvasExtension = (): Extension => ({
  manifest: {
    name: "canvas",
    title: "Canvas",
    description: "Lets agents draw charts, tables and diagrams in the owner's window.",
    tools: [
      {
        name: "canvas_render",
        title: "Canvas",
        kind: "render",
        subject: "title",
        description: CANVAS_DESCRIPTION,
        input: RENDER_INPUT,
      },
    ],
  },
  async tool({ chat, run, call, input }, { server, signal }) {
    const args = { chat, run, call, ...parseRenderInput(input) };
    const { canvas, errors = [] } = await server.call("canvas.render", args, { signal });
    if (errors.length > 0) {
      const text =
        canvas === undefined
          ? `The canvas was not drawn:\n${errors.join("\n")}`
          : `Canvas ${canvas} failed:\n${errors.join("\n")}\nFix it by calling canvas_render with canvas "${canvas}".`;
      return { output: text, outcome: "error" };
    }
    return {
      output: `${args.canvas === undefined ? "Rendered" : "Replaced"} canvas ${canvas ?? ""}: ${args.title}.`,
    };
  },
});
