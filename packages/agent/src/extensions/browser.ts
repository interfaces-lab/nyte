import type { CapabilitiesAction, Extension } from "@nyte-ai/sdk/server";
import { toolInput } from "../read.ts";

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
          "Drive pages of the owner's browser, kept for this chat. It is for pages you operate: trying the site or app you are building, clicking through a flow, filling in a form, using the owner's sign-in, or taking a screenshot the owner asked for. A link in a message is something to read, and web_fetch reads it without opening a page. That covers GitHub links and sites sent as a design reference or an example, where the text and markup are enough to discuss it and borrow from it. When web_fetch answers with an error or an empty page, open the link here. open loads a URL and answers with the page's id and a snapshot. It takes the page you opened last, in place of what it showed; set new only when you need both at once. navigate takes a page to a URL, or back, forward or reload, and answers with a snapshot. close closes a page and its tab: close yours when you are done, except one the owner asked to see. pages lists what is open: your pages, and the Browser tabs the owner shares with you. When they mention a page or tab they have open, call pages first and pass its id as page. A shared tab is theirs: work in it as they asked, and open your own page to go anywhere else. snapshot reads a page as text with a ref on each node, which click, type, press, scroll and evaluate act on. click, type, press and scroll answer with what changed on the page, so take a new snapshot only to read it whole. When you know several of them ahead, such as a form to fill or controls to try, do them in one call with steps: it stops at a step that fails or a page that changes, and answers once with what changed. dialog answers an alert or confirm the page is waiting on. wait waits for the page to load, for text, or for ms. console reads the page's latest console lines. capture saves the page as a PNG and answers with its path.",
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
