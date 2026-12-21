import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ApiJSONObject, Extension, Server } from "@nyte-ai/sdk/server";
import { CANVAS_PREVIEW_WIDTHS, describeCanvasPreview } from "./canvas-preview.ts";
import { toolInput } from "../read.ts";
import { answerImages } from "./images.ts";

const str = { type: "string" } as const;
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
    canvas: {
      ...str,
      description:
        "The id of a canvas to update. The update is added as its next version where the chat is now; the canvas isn't redrawn at its first call.",
    },
    height: { type: "integer", minimum: 80, maximum: 2000, description: "Initial height in px." },
  },
} as const;

const PREVIEW_INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["source"],
  properties: {
    source: RENDER_INPUT.properties.source,
    files: RENDER_INPUT.properties.files,
    theme: {
      type: "string",
      enum: ["light", "dark"],
      description: "The theme to preview in; default the owner's.",
    },
  },
} as const;

const SKILL = [
  "---",
  "name: canvas",
  "description: The nyte/canvas kit and the rules for canvas_render and canvas_preview. Read it before you show the user a chart, table, dashboard or diagram.",
  "---",
  "",
  "# Canvas",
  "",
  "A canvas shows the user a chart, table, dashboard or diagram inline in the chat.",
  "",
  "- When your instructions describe `ui` islands, write one in your reply for a small view that fits it, such as a few Stats, a short Table or one control; it takes no call. Use canvas_render for a canvas that needs a library, its own files or more room, or that you will update.",
  "- `source` is a TSX module whose default export is a React component; split a large one into `files`. Imports: `react`, `react-dom` (createPortal, flushSync), `nyte/canvas`, your own files and `three`, `d3-*`, `recharts`, `@nivo/*`. No network.",
  `- It is ${CANVAS_PREVIEW_WIDTHS.chat} px wide, ${CANVAS_PREVIEW_WIDTHS.phone} on a phone, and grows to 2000 px tall; give an SVG or a @nivo chart's box a fixed pixel height. Take every colour, font and space from the kit, never a literal value.`,
  "- Before rendering, call `canvas_preview` with the same `source` and `files`: it shows you the canvas and its errors, layout findings, console and height without the user seeing it. Fix what it shows, then render once.",
  "- canvas_render answers with the canvas's id and version. To update a canvas, call canvas_render again with its id as `canvas`: the update appears as its next version where the chat is now, not at the call that first drew it, and the chat shows only the latest version. Draw a new canvas, without `canvas`, only for a different subject. What fails to compile or render comes back as the call's error, for you to fix.",
  "",
  "## nyte/canvas",
  "",
  '- Layout: Stack {direction, gap 0-6, align, justify, wrap}, Grid {columns | "auto", minWidth, gap}, Card {title, description, padding}, Section {title, description}, Panes {areas: string[], rows} with Pane {area, title, height}, Divider',
  '- Text: Heading {level}, Text {size, tone: "primary" | "secondary" | "tertiary", weight, mono}, Code {block}, FileLink {path, line}, Badge {tone}, Callout {tone, title}, Kbd {keys}, Icon {name, size}',
  "- Facts: Stat {label, value, detail, delta, trend: number[]}, KeyValue {items: {label, value}[]}, Table {columns: {key, label, align}[], rows: {[key]: node}[]}, Meter {value, max, label}, Delta {value}, DiffStat {added, removed}, Steps {items: {title, body, status}[]}, Tracker {label, data: {tone, label}[]}",
  '- Charts; yFormat, valueFormat and format are functions (n) => string that carry units: LineChart {series: {id, data: {x, y}[]}[], yFormat, area}, BarChart {data: object[], keys: string[], indexBy, layout: "vertical" | "horizontal", mode: "grouped" | "stacked", valueFormat}, PieChart {data: {id, value}[], donut} for up to 5 parts, BarList {data: {label, value}[], format}, StackedBars {label, series: {key, label, tint}[], buckets: {key, label, values}[], format}, Sparkline {values}',
  "- State: `const [value, setValue] = useCanvasState(key, initial)` works like useState, but the value is JSON kept by `key` with this version of the canvas. Put anything the user sets (sliders, toggles, inputs, selections, the open tab) in useCanvasState, not useState, so it carries into the next version; keep a key's name and type the same across versions. A saved value of another JSON type than `initial` falls back to `initial`.",
  "- Controls: Button, Tabs, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, ToggleGroup, Toggle, Switch, Checkbox, Slider, Tooltip, TooltipTrigger, TooltipContent, Collapsible, Spinner. useNivoTheme() gives a @nivo chart its {theme, colors}; useColorScheme()",
  '- Other tone props: "neutral" | "info" | "success" | "warning" | "danger". tint: a colour name such as "blue" or "green".',
  '- Icon names are the app\'s icon set in kebab-case, such as "git-branch", "warning" or "circle-check"; a name it lacks logs the closest ones to the console.',
  "",
].join("\n");

const PREVIEW_DESCRIPTION = `Render a canvas off-screen in the real canvas runtime and see it before the user does: a PNG at the chat column's width (${CANVAS_PREVIEW_WIDTHS.chat} px), its height there and at a phone's width (${CANVAS_PREVIEW_WIDTHS.phone} px), every load or render error with its file and line, layout findings with their fix, and the canvas's console output. Takes the same \`source\` and \`files\` as canvas_render and compiles them the same way; nothing is added to the chat.`;

async function previewCanvas(
  server: Server,
  args: { readonly chat: string; readonly run: string; readonly input: ApiJSONObject },
  signal: AbortSignal,
) {
  const { chat, run } = args;
  const answer = await server.call(
    "canvas.preview",
    { chat, run, ...toolInput(args.input, PREVIEW_INPUT) },
    { signal },
  );
  if (answer.errors !== undefined && answer.errors.length > 0) {
    return {
      output: `The canvas did not compile:\n${answer.errors.join("\n")}`,
      outcome: "error" as const,
    };
  }
  if (answer.preview === undefined) {
    return {
      output: `No preview here: ${answer.unavailable ?? "no window drew it"}. Render with canvas_render; an error it hits comes back as its error.`,
    };
  }
  const { images, notes } = answerImages([
    { data: answer.preview.image, name: "canvas-preview.png" },
  ]);
  return { output: [describeCanvasPreview(answer.preview), ...notes].join("\n"), images };
}

/**
 * The canvas extension: canvas_render, canvas_preview and the canvas skill, which holds the kit's
 * guide. It writes the skill into `skillDir` at once, so the skill is there when the server reads
 * it at registration.
 */
export const canvasExtension = (skillDir: string): Extension => {
  const skill = join(skillDir, "SKILL.md");

  mkdirSync(skillDir, { recursive: true });
  writeFileSync(skill, SKILL);

  return {
    manifest: {
      name: "canvas",
      title: "Canvas",
      description: "Lets agents draw charts, tables and diagrams in the owner's window.",
      skills: [skillDir],
      tools: [
        {
          name: "canvas_render",
          title: "Canvas",
          kind: "render",
          subject: "title",
          streams_input: true,
          description: `Show the user a chart, table, dashboard or diagram inline in the chat. \`source\` is a TSX module whose default export is a React component built with the \`nyte/canvas\` kit. Before your first canvas, read the canvas skill (${skill}) for the kit and its rules.`,
          input: RENDER_INPUT,
        },
        {
          name: "canvas_preview",
          title: "Preview canvas",
          kind: "render",
          description: PREVIEW_DESCRIPTION,
          input: PREVIEW_INPUT,
        },
      ],
    },
    async tool({ tool, chat, run, call, input }, { server, signal }) {
      if (tool === "canvas_preview") return previewCanvas(server, { chat, run, input }, signal);
      const args = { chat, run, call, ...toolInput(input, RENDER_INPUT) };
      const {
        canvas,
        version,
        errors = [],
      } = await server.call("canvas.render", args, {
        signal,
      });
      if (errors.length > 0) {
        const text =
          canvas === undefined
            ? `The canvas was not drawn:\n${errors.join("\n")}`
            : `Canvas ${canvas} failed:\n${errors.join("\n")}\nFix it by calling canvas_render with canvas "${canvas}".`;
        return { output: text, outcome: "error" };
      }
      return {
        output:
          args.canvas === undefined
            ? `Rendered canvas ${canvas ?? ""}, version 1: ${args.title}.`
            : `Added version ${String(version ?? "")} of canvas ${canvas ?? ""} here: ${args.title}.`,
      };
    },
  };
};
