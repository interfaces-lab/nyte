import type { CapabilitiesAction, Extension } from "@nyte-ai/sdk/server";
import { toolInput } from "../read.ts";

const ACTIONS: readonly CapabilitiesAction[] = [
  "open",
  "snapshot",
  "click",
  "type",
  "press",
  "scroll",
  "wait",
  "console",
  "capture",
  "evaluate",
];

const str = (description: string) => ({ type: "string", description }) as const;
const bool = (description: string) => ({ type: "boolean", description }) as const;
const pick = <const Values extends readonly string[]>(description: string, ...values: Values) =>
  ({ type: "string", enum: values, description }) as const;

const INPUT = {
  type: "object",
  additionalProperties: false,
  required: ["action"],
  properties: {
    action: pick("What to do.", ...ACTIONS),
    page: str("The page's id; the page opened last when left out."),
    url: str("open: the URL."),
    ref: str("A node's ref from the latest snapshot: the node to act on, or for snapshot to read."),
    button: pick("click: the button.", "left", "right", "middle"),
    double: bool("click: a double click."),
    text: str("type: the text. wait: the text to wait for."),
    clear: bool("type: empty the field first. console: empty the console after."),
    submit: bool("type: press Enter after."),
    key: str("press: the key, such as Enter or Meta+A."),
    direction: pick("scroll: which way.", "up", "down", "top", "bottom"),
    pages: { type: "number", minimum: 0.1, description: "scroll: how far, in pages." },
    for: pick("wait: what for.", "loaded", "text", "delay"),
    gone: bool("wait: wait for the text to disappear."),
    ms: { type: "number", minimum: 0, description: "wait: how long, in milliseconds." },
    limit: { type: "integer", minimum: 1, maximum: 200, description: "console: how many lines." },
    expression: str("evaluate: a JavaScript expression; with ref, the node is `node`."),
  },
} as const;

export const browserExtension = (): Extension => ({
  manifest: {
    name: "browser",
    title: "Browser",
    description: "Lets agents open and drive pages in the owner's browser.",
    tools: [
      {
        name: "browser",
        title: "Browser",
        kind: "browse",
        subject: "action",
        description:
          "Drive pages of the owner's browser, kept for this chat. open loads a URL in a new page and answers with its id and a snapshot. snapshot reads a page as text with a ref on each node, which click, type, press, scroll and evaluate act on. wait waits for the page to load, for text, or for ms. console reads the page's latest console lines. capture saves the page as a PNG and answers with its path.",
        input: INPUT,
      },
    ],
  },
  async tool({ chat, run, input }, { server, signal }) {
    const { action, ...args } = toolInput(input, INPUT);
    const acted = await server.call("browser.act", { chat, run, action, args }, { signal });
    const lines = [acted.text];
    if (acted.page !== undefined) lines.push(`(page ${acted.page})`);
    if (acted.image !== undefined) lines.push(`Saved to ${acted.image}.`);
    return { output: lines.join("\n") };
  },
});
