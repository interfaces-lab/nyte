// The diffs in the Changes tab, with comments and find.
import { change, LONG_EDIT, repository } from "../samples/workbench.mjs";
import { box, button, changes, click, COMMENT, field, FIND, find, gutter, item, look, NOTICES, openFind, openOptions, socket, STACK, viewed } from "../samples/workbench-changes.mjs";

export default [
  {
    ...socket({ steps: async (page) => {
      await gutter(page, 6).hover();
      await page.waitForTimeout(100);
    } }),
    name: "diff-stack",
    surface: STACK,
    doc: "Line comments start from the button that shows beside a hovered line.",
    actions: {
      "diff.toggle-file": button("Collapse connect/socket.ts"),
      "diff.comment-file": button("Comment on connect/socket.ts"),
      "diff.revert": button("Revert connect/socket.ts"),
      "diff.viewed": box("Mark connect/socket.ts viewed"),
      "diff.comment-line": "[data-utility-button]",
      "diff.find-key": null,
    },
  },
  {
    ...changes(undefined, repository([], { extra: [change("connect/events.ts", LONG_EDIT)] })),
    name: "diff-stack-long-gap",
    surface: STACK,
    actions: {
      "diff.expand-up": button("Show 20 more lines above"),
      "diff.expand-down": button("Show 20 more lines below"),
      "diff.expand-all": button("Expand the entire hidden region"),
    },
  },
  { ...socket({ storage: look({ layout: "split" }), steps: click(button("Maximize workbench")) }), name: "diff-stack-split", surface: STACK, actions: {} },
  {
    ...changes(undefined, { steps: async (page) => {
      await openOptions(page);
      await item("Collapse All Files")(page).click();
    } }),
    name: "diff-stack-collapsed",
    surface: STACK,
    actions: { "diff.toggle-file": button("Expand connect/socket.ts") },
  },
  { ...changes(undefined, repository([], { extra: NOTICES })), name: "diff-stack-notices", surface: STACK, doc: "Files with no text diff to show.", actions: {} },
  {
    ...socket({ call: { "git.patches": undefined } }),
    name: "diff-stack-loading",
    surface: STACK,
    doc: "Headers only. A failed read is asked for again at once, so \"The patch could not be read.\" never stays on screen.",
    actions: {},
  },
  {
    ...socket({ storage: viewed({ "connect/socket.ts": "blob_connect/socket.ts", "docs/reconnect.md": "blob_before" }), steps: async (page) => {
      await button("Collapse connect/socket.ts")(page).click();
    } }),
    name: "diff-stack-viewed",
    surface: STACK,
    doc: "The second file changed after it was marked viewed.",
    actions: { "diff.viewed": box("Mark connect/socket.ts not viewed") },
  },
  {
    ...changes({ kind: "branch", base: "main" }),
    name: "diff-stack-read-only",
    surface: STACK,
    doc: "No Revert outside the working tree.",
    actions: {},
  },
  {
    ...socket({ steps: async (page) => {
      await button("Comment on connect/socket.ts")(page).click();
      await field("Comment")(page).fill("Clear the timer in close too.");
    } }),
    name: "diff-comment",
    surface: COMMENT,
    doc: "With no chat to take it, a toast says to open one.",
    actions: {
      "diff-comment.text": field("Comment"),
      "diff-comment.send-key": null,
      "diff-comment.cancel": button("Cancel"),
      "diff-comment.send": button("Add to Chat"),
    },
  },
  { ...socket({ steps: click(button("Comment on connect/socket.ts")) }), name: "diff-comment-empty", surface: COMMENT, actions: {} },
  {
    ...socket({ steps: async (page) => {
      await gutter(page, 6).hover();
      const plus = await page.locator("[data-utility-button]").first().boundingBox();
      await page.mouse.move(plus.x + 8, plus.y + 8);
      await page.mouse.down();
      await page.mouse.move(plus.x + 8, plus.y + 48, { steps: 5 });
      await page.mouse.up();
    } }),
    name: "diff-comment-range",
    surface: COMMENT,
    actions: {},
  },
  {
    ...socket({ steps: async (page) => {
      await page.locator("[data-changes-stack] [data-column-number][data-line-type*=deletion]").first().hover();
      await page.locator("[data-utility-button]").first().click();
    } }),
    name: "diff-comment-before-change",
    surface: COMMENT,
    actions: {},
  },
  {
    ...socket({ steps: (page) => find(page, "backoff") }),
    name: "find-changes",
    surface: FIND,
    actions: {
      "find-changes.query": field("Find in changes"),
      "find-changes.case": button("Match case"),
      "find-changes.word": button("Match whole word"),
      "find-changes.regex": button("Use regular expression"),
      "find-changes.previous": button("Previous match"),
      "find-changes.next": button("Next match"),
      "find-changes.close": button("Close find"),
    },
  },
  { ...socket({ steps: openFind }), name: "find-changes-empty", surface: FIND, actions: {} },
  { ...socket({ steps: (page) => find(page, "billing") }), name: "find-changes-no-results", surface: FIND, actions: {} },
  { ...socket({ steps: async (page) => { await find(page, "backoff("); await button("Use regular expression")(page).click(); await page.waitForTimeout(300); } }), name: "find-changes-invalid-pattern", surface: FIND, actions: {} },
];
