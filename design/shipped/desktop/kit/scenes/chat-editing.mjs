import { bench, composer, NYTE, openBench, RETRY_ROW, STEPS, thread, WINDOW_PNG } from "../samples/chat.mjs";

const settle = (page, ms = 700) => page.waitForTimeout(ms);
const GUIDE = "docs/reconnect.md";
const CODE = "packages/sdk/src/connect/backoff.ts";
const GUIDE_TEXT = `---
title: Reconnecting
owner: sam
reviewed: 2025-12-30
---

# Reconnecting

The app keeps **one socket** open to its server. When it drops, the app *waits* before it dials again. See [the pairing guide](./pairing.md) and [AWS's note on jitter](https://aws.amazon.com/blogs/architecture/exponential-backoff-and-jitter/).

- [x] Add jitter
- [ ] Show the wait in the sidebar

\`\`\`mermaid
flowchart LR
  A[Open] -->|closes| B[Wait]
  B -->|timer| C[Connect]
  C -->|answers| A
\`\`\`

| Failure | Wait |
| --- | --- |
| First | 250 ms |
| Eighth and later | 30 s |

\`\`\`ts
backoff.reset();
\`\`\`
`;
const PICTURE_TEXT = `# Sidebar on the right

![The sidebar on the right edge](./images/sidebar-right.png)

The picture below was moved, so its words are drawn in its place.

![The old sidebar](./images/sidebar-left.png)
`;
const CODE_TEXT = `import { randomJitter } from "./jitter.ts";

const FIRST_WAIT_MS = 250;
const LONGEST_WAIT_MS = 30_000;

export function createBackoff(jitter = randomJitter) {
  let failures = 0;

  return {
    wait: () => {
      const wait = Math.min(LONGEST_WAIT_MS, FIRST_WAIT_MS * 2 ** failures);

      failures += 1;

      return jitter(wait);
    },
    reset: () => {
      failures = 0;
    },
  };
}
`;
const opened = (path, text) => ({ when: { path }, value: { version: 1, text, disk: "v1" } });
const file = (path) => ({ id: `file_${path}`, kind: "file", slot: "editor", state: { path: `${NYTE}/${path}` } });
const PATHS = [
  "AGENTS.md",
  "README.md",
  "docs/",
  "docs/pairing.md",
  "docs/reconnect.md",
  "docs/images/",
  "docs/images/sidebar-right.png",
  "packages/",
  "packages/sdk/",
  "packages/sdk/src/",
  "packages/sdk/src/connect/",
  "packages/sdk/src/connect/backoff.ts",
  "packages/sdk/src/connect/socket.ts",
  "server/",
  "server/main.go",
];
/** The chat with these tabs open in its workbench. */
const editing = (tab, { call = {}, watch = {}, steps, ...rest } = {}) => ({
  ...thread({
    steps: STEPS,
    watch: {
      "desks.watch": bench(RETRY_ROW, tab),
      "documents.open": [opened(GUIDE, GUIDE_TEXT), opened("docs/sidebar.md", PICTURE_TEXT), opened(CODE, CODE_TEXT)],
      "files.watch": { cursor: "1", root: NYTE, files: PATHS },
      "language.diagnostics": { diagnostics: [] },
      ...watch,
    },
    call: { "language.status": { servers: [{ name: "typescript-language-server", root: NYTE, state: "ready" }] }, "files.list": { files: PATHS }, ...call },
  }),
  ...rest,
  steps: async (page) => {
    await openBench(page);
    await settle(page);
    await steps?.(page);
  },
});
const panel = (page) => page.locator("[data-editor-panel]");
const inPanel = (name) => (page) => panel(page).getByRole("button", { name, exact: true });
const document = (page) => panel(page).locator('[contenteditable="true"][aria-multiline]').first();

const markdown = (scene) => ({ surface: "desktop-chat/Markdown document", ...scene });
const code = (scene) => ({ surface: "desktop-chat/Code editor commands", ...scene });
const wide = (page) => page.getByRole("button", { name: "Maximize workbench" }).click();

const drop = (scene) => ({ surface: "desktop-chat/File tree drop", ...scene });
const tree = (tab, steps, rest) =>
  editing(tab, {
    ...rest,
    steps: async (page) => {
      await wide(page);
      await inPanel("Editor Sidebar")(page).click();
      await settle(page);
      await steps?.(page);
    },
  });
const row = (name) => (page) => panel(page).getByRole("treeitem", { name }).first();
/** Picks a row up and carries it over a place without letting go. */
const carry = async (page, from, to) => {
  const [a, b] = [await from.boundingBox(), await to.boundingBox()];
  await page.mouse.move(a.x + 40, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + 60, a.y + a.height / 2 + 6, { steps: 4 });
  await page.mouse.move(b.x + Math.min(80, b.width / 2), b.y + b.height / 2, { steps: 10 });
  await settle(page, 400);
};

export default [
  // Markdown document
  {
    ...editing(file(GUIDE), { height: 1180 }),
    ...markdown({
      name: "markdown-document",
      doc: "A plain click on a link places the caret. Command and a click opens it. Typing #, >, -, 1. or ``` and a space starts that block.",
      actions: {
        "markdown.field": document,
        "markdown.open-link": (page) => document(page).getByRole("link", { name: "the pairing guide" }),
        "markdown.task": (page) => document(page).getByRole("checkbox").last(),
        "markdown.edit-diagram": inPanel("Edit Diagram"),
        "markdown.diagram-source": inPanel("Show Source"),
        ...Object.fromEntries(
          ["bold", "italic", "strike", "code", "undo", "redo", "line-break", "split-item", "indent", "next-cell", "typed-block", "typed-mark"].map((name) => [
            `markdown.${name}`,
            null,
          ]),
        ),
      },
    }),
  },
  {
    ...editing(file(GUIDE), {
      height: 1180,
      steps: async (page) => {
        await inPanel("Edit Diagram")(page).click();
        await settle(page);
      },
    }),
    ...markdown({ name: "markdown-document-edit-diagram", doc: "The source under the diagram can be edited." }),
  },
  {
    ...editing(file(GUIDE), {
      height: 1180,
      steps: async (page) => {
        await inPanel("Show Source")(page).click();
        await settle(page);
      },
    }),
    ...markdown({ name: "markdown-document-diagram-source", doc: "This source is read only." }),
  },
  {
    ...editing(file("docs/sidebar.md"), {}),
    ...markdown({
      name: "markdown-document-images",
      serve: (request) => (/\/api\/files\?.*sidebar-right/u.test(request.url()) ? { contentType: "image/png", body: WINDOW_PNG } : undefined),
    }),
  },

  // Code editor commands
  {
    ...editing(file(CODE), {
      steps: async (page) => {
        await wide(page);
        await settle(page);
        await panel(page).getByText("failures", { exact: true }).first().dblclick();
        for (let more = 0; more < 2; more += 1) await page.keyboard.press("Meta+d");
        await settle(page);
      },
    }),
    ...code({
      name: "code-editor-commands",
      doc: "Three occurrences selected at once, each with its own caret. These commands have no menu.",
      actions: Object.fromEntries(
        [
          "next-occurrence",
          "all-occurrences",
          "delete-line",
          "toggle-case",
          "line-above",
          "join-lines",
          "caret-per-line",
          "clone-caret",
          "clone-caret-tap",
          "add-caret",
        ].map((name) => [`code-editor.${name}`, null]),
      ),
    }),
  },

  // File tree drop
  {
    ...tree(file(CODE), async (page) => {
      await carry(page, row(/^README\.md/)(page), row(/^server/)(page));
    }),
    ...drop({ name: "tree-drop", doc: "Let go over a folder to move the file there. Open tabs follow it.", actions: { "tree-drop.move": row(/^README\.md/) } }),
  },
  {
    ...tree(
      file(CODE),
      async (page) => {
        await carry(page, row(/^README\.md/)(page), row(/^server/)(page));
        await page.mouse.up();
        await settle(page);
      },
      { call: { "files.move": { error: "A file with that name is already there." } } },
    ),
    ...drop({ name: "tree-drop-failed", doc: "The row goes back to where it was." }),
  },
  {
    ...tree(
      file(CODE),
      async (page) => {
        await page.getByRole("button", { name: /^Restore/ }).click();
        await settle(page);
        if (!(await row(/^README\.md/)(page).isVisible())) await inPanel("Editor Sidebar")(page).click();
        await settle(page);
        await carry(page, row(/^README\.md/)(page), composer(page));
      },
      { width: 1680 },
    ),
    surface: "desktop-chat/Composer",
    name: "composer-dragging-mention",
    doc: "Rows from the explorer light the frame and leave the placeholder as it was.",
  },
];
