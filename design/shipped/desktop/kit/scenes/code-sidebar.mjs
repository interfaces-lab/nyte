// The Nyte Code sidebar's Search and Changes views.
import { BACKOFF, button, CHANGES, changed, codeWindow, REPOSITORY, SOCKET, span, stream, TEXT } from "../samples/code.mjs";

const found = (path, words, count = 9) => {
  const matches = [];
  for (let nth = 0; nth < count; nth += 1) {
    try {
      const { start } = span(path, words, nth);
      matches.push({ line: start.line + 1, column: start.character + 1, length: words.length, text: TEXT[path].split("\n")[start.line] });
    } catch {
      break;
    }
  }
  return { path, matches };
};
const FOUND = [found(BACKOFF, "backoff("), found(SOCKET, "backoff("), found("src/connect/backoff.test.ts", "backoff(")];

const query = (page) => page.getByLabel("Search files", { exact: true });
const search = (name, { words = "backoff(", results, fails, server = {}, then, ...rest } = {}) =>
  codeWindow({
    name: `code-search${name}`,
    surface: "desktop-workbench/Code search",
    server,
    needs: { ...(results === undefined ? {} : { streams: { "files.search": results } }), ...(fails === undefined ? {} : { fails: { "files.search": fails } }) },
    steps: async (page) => {
      await button("Search")(page).click();
      if (words !== "") await query(page).fill(words);
      await page.waitForTimeout(500);
      await then?.(page);
    },
    actions: {},
    ...rest,
  });

const changes = (name, { files = CHANGES, repository = REPOSITORY, call = {}, then, ...rest } = {}) =>
  codeWindow({
    name: `code-changes${name}`,
    surface: "desktop-workbench/Code changes",
    server: { watch: { "git.watch": { cursor: "1", ...(repository === undefined ? {} : { repository }), files } }, call },
    steps: async (page) => {
      await page.getByRole("button", { name: /^Changes/ }).click();
      await then?.(page);
    },
    actions: {},
    ...rest,
  });
const message = (page) => page.getByRole("textbox", { name: "Commit message" });
const commit = (words) => async (page) => {
  await message(page).fill("Wait longer after each failed reconnect");
  await button(words)(page).click();
};

const discard = (name, path, { then, ...rest } = {}) => ({
  ...changes(name, {
    then: async (page) => {
      await page.getByRole("button", { name: `Open diff for ${path}` }).hover();
      await button(`Discard changes in ${path}`)(page).click();
      await then?.(page);
    },
    ...rest,
  }),
  name: `code-discard${name}`,
  surface: "desktop-workbench/Code discard dialog",
});
const dialog = (page) => page.getByRole("alertdialog");

export default [
  search("", {
    results: stream(FOUND, { ends: true }),
    then: (page) => button("Toggle search details")(page).click(),
    actions: {
      "code-search.query": query,
      "code-search.case": button("Match case"),
      "code-search.word": button("Match whole word"),
      "code-search.regex": button("Use regular expression"),
      "code-search.details": button("Toggle search details"),
      "code-search.include": (page) => page.getByLabel("Files to include"),
      "code-search.exclude": (page) => page.getByLabel("Files to exclude"),
      "code-search.result": (page) => page.getByRole("button", { name: `${SOCKET} line ${String(span(SOCKET, "backoff(").start.line + 1)}` }),
    },
  }),
  search("-idle", { words: "" }),
  search("-searching", { results: stream(FOUND.slice(0, 1)) }),
  search("-limited", {
    words: "const",
    results: stream([{ path: "src/server/broker.ts", matches: Array.from({ length: 400 }, (_, index) => ({ line: index + 1, column: 1, length: 5, text: `const route${String(index)} = handler(${String(index)});` })) }], { ends: true }),
  }),
  search("-no-match", { words: "exponential", results: stream([], { ends: true }) }),
  search("-error", { words: "backoff(", fails: "missing closing ): backoff(", then: (page) => button("Use regular expression")(page).click() }),

  changes("", {
    repository: { ...REPOSITORY, upstream: { ...REPOSITORY.upstream, ahead: 2, behind: 1 } },
    then: async (page) => {
      await message(page).fill("Wait longer after each failed reconnect");
      await page.getByRole("button", { name: `Open diff for ${BACKOFF}` }).hover();
    },
    doc: "A file's Discard button shows while the pointer is on its row.",
    actions: {
      "code-changes.push": button("Push ↑2"),
      "code-changes.message": message,
      "code-changes.commit": button("Commit 4 files"),
      "code-changes.stage": (page) => page.getByRole("checkbox", { name: `Stage ${BACKOFF}` }),
      "code-changes.open": (page) => page.getByRole("button", { name: `Open diff for ${BACKOFF}` }),
      "code-changes.discard": button(`Discard changes in ${BACKOFF}`),
    },
  }),
  changes("-staged", {
    files: [changed("docs/reconnect.md", "modified"), changed(BACKOFF, "added", { index: "A" }), changed(SOCKET, "modified", { index: "M" }), changed("src/connect/timer.ts", "deleted"), changed("src/connect/clock.ts", "renamed", { from: "src/clock.ts" })],
  }),
  changes("-committing", { then: commit("Commit 4 files") }),
  changes("-error", { call: { "git.stage": {}, "git.commit": { error: "pre-commit hook failed: 2 files need formatting" } }, then: commit("Commit 4 files") }),
  changes("-clean", { files: [] }),
  changes("-not-a-repository", { files: [], repository: undefined }),

  discard("", BACKOFF, {
    actions: {
      "code-discard.cancel": (page) => dialog(page).getByRole("button", { name: "Cancel" }),
      "code-discard.confirm": (page) => dialog(page).getByRole("button", { name: "Discard Changes" }),
    },
  }),
  discard("-untracked", "src/connect/backoff.test.ts"),
  discard("-pending", BACKOFF, { then: (page) => dialog(page).getByRole("button", { name: "Discard Changes" }).click() }),
  discard("-error", BACKOFF, {
    call: { "git.discard": { error: "Unable to create .git/index.lock: File exists." } },
    then: (page) => dialog(page).getByRole("button", { name: "Discard Changes" }).click(),
  }),
];
