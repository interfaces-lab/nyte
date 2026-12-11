import type { CapabilitiesAction, Extension } from "@nyte-ai/sdk/server";

const str = { type: "string" };
const bool = { type: "boolean" };
const pick = (...values: string[]) => ({ type: "string", enum: values });
const num = (minimum: number) => ({ type: "number", minimum });
const page = { ...str, description: "The page's id; the page opened last when left out." };
const ref = { ...str, description: "A node's ref from the latest snapshot." };
const obj = (properties: Record<string, unknown>, ...required: string[]) => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});
const on = (properties: Record<string, unknown>, ...required: string[]) =>
  obj({ page, ...properties }, ...required);

type Spec = readonly [title: string, description: string, input: ReturnType<typeof obj>];

const SPECS: Record<CapabilitiesAction, Spec> = {
  open: [
    "Open page",
    "Open a URL in a new page of the owner's browser, kept for this chat, and answer with its id and a snapshot of it.",
    obj({ url: { ...str, minLength: 1, description: "The URL to open." } }, "url"),
  ],
  snapshot: [
    "Read page",
    "Read a page as text, with a ref on each node to act on; with ref, only that node and what it holds.",
    on({ ref }),
  ],
  click: [
    "Click",
    "Click a node of the page by its ref.",
    on({ ref, button: pick("left", "right", "middle"), double: bool }, "ref"),
  ],
  type: [
    "Type",
    "Type text into a field of the page by its ref; clear empties it first, submit presses Enter after.",
    on({ ref, text: str, clear: bool, submit: bool }, "ref", "text"),
  ],
  press: [
    "Press key",
    "Press a key, such as Enter or Meta+A, on the page or on a node by its ref.",
    on({ key: str, ref }, "key"),
  ],
  scroll: [
    "Scroll",
    "Scroll the page, or a node by its ref, up or down by pages, or to the top or bottom.",
    on({ direction: pick("up", "down", "top", "bottom"), ref, pages: num(0.1) }, "direction"),
  ],
  wait: [
    "Wait",
    "Wait for the page to load, for text to appear or, with gone, to disappear, or for ms milliseconds.",
    on({ for: pick("loaded", "text", "delay"), text: str, gone: bool, ms: num(0) }, "for"),
  ],
  console: [
    "Read console",
    "Read the page's latest console lines; clear empties the console after.",
    on({ limit: { type: "integer", minimum: 1, maximum: 200 }, clear: bool }),
  ],
  capture: [
    "Capture page",
    "Capture the page as a PNG, and answer with the path of the file it is saved to.",
    on({}),
  ],
  evaluate: [
    "Evaluate",
    "Evaluate a JavaScript expression in the page, or with ref on that node as `node`, and answer with its value.",
    on({ expression: str, ref }, "expression"),
  ],
};

const hasAction = (name: string): name is CapabilitiesAction => Object.hasOwn(SPECS, name);

export const browserExtension = (): Extension => ({
  manifest: {
    name: "browser",
    title: "Browser",
    description: "Lets agents open and drive pages in the owner's browser.",
    tools: Object.entries(SPECS).map(([action, [title, description, input]]) => ({
      name: `browser_${action}`,
      kind: "browse",
      title,
      ...(input.required.length > 0 && { subject: input.required.at(-1) }),
      description,
      input,
    })),
  },
  async tool({ chat, run, tool, input }, { server, signal }) {
    const action = tool.startsWith("browser_") ? tool.slice(8) : "";
    if (!hasAction(action)) throw new Error(`The browser has no tool ${tool}.`);
    const acted = await server.call("browser.act", { chat, run, action, args: input }, { signal });
    const lines = [acted.text];
    if (acted.page !== undefined) lines.push(`(page ${acted.page})`);
    if (acted.image !== undefined) lines.push(`Saved to ${acted.image}.`);
    return { output: lines.join("\n") };
  },
});
