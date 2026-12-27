---
name: canvas
description: The nyte/canvas kit and the rules for canvas_render. Read it before you show the user a chart, table, dashboard or diagram.
---

# Canvas

A canvas shows the user a chart, table, dashboard or diagram inline in the chat.

- When your instructions describe `ui` islands, write one in your reply for a small view that fits it, such as a few Stats, a short Table or one control; it takes no call. Use canvas_render for a canvas that needs a library, its own files or more room, or that you will update.
- `source` is a TSX module whose default export is a React component; split a large one into `files`. Imports: `react`, `react-dom` (createPortal, flushSync), `nyte/canvas`, your own files and `three`, `d3-*`, `recharts`, `@nivo/*`. No network.
- It is 688 px wide, 358 on a phone, and grows to 2000 px tall; give an SVG or a @nivo chart's box a fixed pixel height. Take every colour, font and space from the kit, never a literal value.
- canvas_render draws the canvas for the user and answers with its id and version, and with any layout findings, such as text that runs past the edge at either width. Call it straight away: there is no preview, and an answer without findings needs no second look. To update a canvas, call canvas_render again with its id as `canvas`: the update appears as its next version where the chat is now, not at the call that first drew it, and the chat shows only the latest version. Draw a new canvas, without `canvas`, only for a different subject. What fails to compile or render comes back as the call's error. Fix that, and any findings, with an update.

## nyte/canvas

- Layout: Stack {direction, gap 0-6, align, justify, wrap}, Grid {columns | "auto", minWidth, gap}, Card {title, description, padding}, Section {title, description}, Panes {areas: string[], rows} with Pane {area, title, height}, Divider
- Text: Heading {level}, Text {size, tone: "primary" | "secondary" | "tertiary", weight, mono}, Code {block}, FileLink {path, line}, Badge {tone}, Callout {tone, title}, Kbd {keys}, Icon {name, size}
- Facts: Stat {label, value, detail, delta, trend: number[]}, KeyValue {items: {label, value}[]}, Table {columns: {key, label, align}[], rows: {[key]: node}[]}, Meter {value, max, label}, Delta {value}, DiffStat {added, removed}, Steps {items: {title, body, status}[]}, Tracker {label, data: {tone, label}[]}
- Charts; yFormat, valueFormat and format are functions (n) => string that carry units: LineChart {series: {id, data: {x, y}[]}[], yFormat, area}, BarChart {data: object[], keys: string[], indexBy, layout: "vertical" | "horizontal", mode: "grouped" | "stacked", valueFormat}, PieChart {data: {id, value}[], donut} for up to 5 parts, BarList {data: {label, value}[], format}, StackedBars {label, series: {key, label, tint}[], buckets: {key, label, values}[], format}, Sparkline {values}
- State: `const [value, setValue] = useCanvasState(key, initial)` works like useState, but the value is JSON kept by `key` with this version of the canvas. Put anything the user sets (sliders, toggles, inputs, selections, the open tab) in useCanvasState, not useState, so it carries into the next version; keep a key's name and type the same across versions. A saved value of another JSON type than `initial` falls back to `initial`.
- Controls: Button, Tabs, Select, SelectTrigger, SelectValue, SelectContent, SelectItem, ToggleGroup, Toggle, Switch, Checkbox, Slider, Tooltip, TooltipTrigger, TooltipContent, Collapsible, Spinner. useNivoTheme() gives a @nivo chart its {theme, colors}; useColorScheme()
- Other tone props: "neutral" | "info" | "success" | "warning" | "danger". tint: a colour name such as "blue" or "green".
- Icon names are the app's icon set in kebab-case, such as "git-branch", "warning" or "circle-check"; a name it lacks comes back as a finding with the closest ones.
