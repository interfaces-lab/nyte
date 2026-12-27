import type { CapabilitiesAction, Extension } from "@nyte-ai/sdk/server";
import type { XStatic } from "typebox/schema";

const ACTIONS: readonly CapabilitiesAction[] = [
  "open",
  "navigate",
  "close",
  "pages",
  "snapshot",
  "click",
  "type",
  "press",
  "scroll",
  "wait",
  "console",
  "capture",
  "evaluate",
  "dialog",
  "steps",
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
    url: str("open, navigate: the URL."),
    new: bool("open: keep the pages open now as they are, and open another."),
    to: pick("navigate: in place of a URL, where to.", "back", "forward", "reload"),
    all: bool("close: every page you opened in this chat."),
    ref: str(
      "A node's ref from the latest snapshot: the node to act on, or for snapshot to read from.",
    ),
    button: pick("click: the button.", "left", "right", "middle"),
    double: bool("click: a double click."),
    text: str("type: the text, or the option to choose in a select. wait: the text to wait for."),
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
    steps: {
      type: "array",
      items: { type: "object" },
      description:
        "steps: what to do in order, each an object with its action (click, type, press or scroll) and that action's fields.",
    },
    accept: bool("dialog: true to accept the page's alert or confirm, false to dismiss it."),
  },
} as const;

export default {
  manifest: {
    name: "browser",
    title: "Browser",
    description: "Lets agents open and drive pages in the owner's browser.",
    tools: [
      {
        name: "browser",
        title: "Browser",
        kind: "browse",
        execution_mode: "sequential",
        subject: "action",
        description: `Operate pages in the owner's browser: try the site you are building, click through a flow, use the owner's sign-in or take a screenshot. To read a link use web_fetch, and open it here only when that fails.
- open and navigate answer with a snapshot: the page as text, with the refs click, type, press, scroll and evaluate act on. Those answer with what changed, so take a new snapshot only to read the whole page.
- open reuses your last page unless new is set. Close yours when done, except one the owner asked to see.
- pages lists your pages and the tabs the owner shares. When they mention an open tab, pass its id as page, and open your own page to go elsewhere.
- steps runs several known actions in one call, and stops when one fails or the page changes.
- capture saves a PNG and answers with its path.`,
        input: INPUT,
      },
    ],
  },
  async tool({ chat, run, input }, { server, signal }) {
    // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The server validated it.
    const { action, ...args } = input as XStatic<typeof INPUT>;
    const acted = await server.call("browser.act", { chat, run, action, args }, { signal });
    const lines = [acted.text];
    if (acted.page !== undefined) lines.push(`(page ${acted.page})`);
    if (acted.image !== undefined) lines.push(`Saved to ${acted.image}.`);
    return { output: lines.join("\n") };
  },
} satisfies Extension;
