// What a language server adds to the editor: completions, hover, places, code actions, rename, hints, calls, and the
// message at the caret. All are in a Nyte Code window but the definition peek, which only the main window opens.
import { NYTE } from "../sample.mjs";
import { BACKOFF, benchTab, button, caret, codeWindow, language, mainWindow, place, SOCKET, span } from "../samples/code.mjs";

const markdown = (value) => ({ kind: "markdown", value });
const file = (path, line) => `[${path.split("/").at(-1)}](file://${NYTE}/${path}#L${String(line)})`;
const DOCS = markdown(
  `\`\`\`typescript\n(method) Backoff.next(): number\n\`\`\`\nThe next wait in milliseconds. It doubles after each failure, up to \`most\`.\n\nSee ${file(SOCKET, 27)} and [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455).`,
);

const surface =
  (prefix, name) =>
  (state, { answers = {}, server = {}, ...rest } = {}) =>
    codeWindow({
      name: `${prefix}${state}`,
      surface: `desktop-workbench/${name}`,
      server: { ...server, call: { "language.request": language(answers), ...server.call } },
      actions: {},
      ...rest,
    });
/** Puts the caret in a word, then presses a key. */
const at =
  (line, words, key, { then, wait = 250, ...options } = {}) =>
  async (page) => {
    await caret(page, line, words, options);
    if (key !== undefined) await page.keyboard.press(key);
    await page.waitForTimeout(wait);
    await then?.(page);
  };
const typing = (words) => async (page) => {
  await caret(page, 27, "this", { inside: 0 });
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(150);
  await page.keyboard.type(words, { delay: 40 });
  await page.waitForTimeout(500);
};

const intel = surface("code-intelligence", "Code intelligence");
const shortcuts =
  "complete-type complete-key parameters-key hover hover-key definition-key definition-click definition-middle type-definition-click type-definition-key peek-key references-key implementation-key rename-key actions-key format-key calls-key snippet-key dismiss-key next-occurrence-key all-occurrences-key delete-lines-key toggle-case-key line-before-key join-lines-key caret-lines-key clone-caret-key";

const MEMBERS = [
  {
    label: "next",
    kind: 2,
    detail: "(method) Backoff.next(): number",
    documentation: markdown(
      `The next wait in milliseconds. It doubles after each failure, up to \`most\`.\n\nUsed in ${file(SOCKET, 27)}. See [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455).`,
    ),
    sortText: "1",
  },
  { label: "options", kind: 10, detail: "BackoffOptions", documentation: "", sortText: "2" },
  { label: "reset", kind: 2, detail: "(method) Backoff.reset(): void", documentation: markdown("Starts over at the first wait."), sortText: "3" },
  { label: "retryDelay", kind: 10, detail: "number", documentation: markdown("Use `next` instead."), tags: [1], sortText: "4" },
  { label: "wait", kind: 10, detail: "number", documentation: "", sortText: "5" },
];
const completions = surface("code-completions", "Completions");
const offered = { "textDocument/completion": { items: MEMBERS, isIncomplete: false }, "completionItem/resolve": null };
const list = (page) => page.getByRole("dialog", { name: "Completions" });

const WRONG = {
  range: span(BACKOFF, "Math.round(delay)"),
  severity: 1,
  message: "Type 'string' is not assignable to type 'number'.",
  source: "ts",
  code: 2322,
};
const FIXES = [
  {
    title: "Convert to number",
    kind: "quickfix",
    isPreferred: true,
    edit: { changes: { [`file://${NYTE}/${BACKOFF}`]: [{ range: WRONG.range, newText: "Number(delay)" }] } },
  },
  { title: "Change return type to string", kind: "quickfix", command: { title: "Change", command: "_typescript.applyFix" } },
  { title: "Add '// @ts-ignore'", kind: "quickfix", command: { title: "Ignore", command: "_typescript.applyFix" } },
];
const wrong = { watch: { "language.diagnostics": { diagnostics: [WRONG] } } };
const hover = surface("code-hover", "Hover card");
const pointing = (line, words, then) => async (page) => {
  await caret(page, 3, "export");
  await caret(page, line, words, { hover: true, wait: 900 });
  await then?.(page);
};

const locations = surface("code-locations", "Locations menu");
const USES = [
  place(BACKOFF, "backoff("),
  place(SOCKET, "backoff"),
  place(SOCKET, "backoff(clock)"),
  place("src/connect/backoff.test.ts", "backoff }"),
  place("src/connect/backoff.test.ts", "backoff(testClock())"),
];

const actions = surface("code-actions", "Code actions menu");
const REFACTORS = [
  ...FIXES.slice(0, 2),
  {
    title: "Extract to constant in enclosing scope",
    kind: "refactor.extract.constant",
    command: { title: "Extract", command: "_typescript.applyRefactoring" },
  },
  { title: "Extract to method in class 'Backoff'", kind: "refactor.extract.function", disabled: { reason: "Cannot extract a return" } },
  { title: "Inline variable", kind: "refactor.inline.variable", command: { title: "Inline", command: "_typescript.applyRefactoring" } },
  { title: "Convert to optional chain", kind: "refactor.rewrite.expression", command: { title: "Rewrite", command: "_typescript.applyRefactoring" } },
  { title: "Move to a new file", kind: "refactor", command: { title: "Move", command: "_typescript.applyRefactoring" } },
  { title: "Organize Imports", kind: "source.organizeImports", command: { title: "Organize", command: "_typescript.organizeImports" } },
  { title: "Explain this error", kind: "", command: { title: "Explain", command: "_typescript.explain" } },
];

const rename = surface("code-rename", "Rename symbol popover");
const renaming = { "textDocument/prepareRename": { range: span(BACKOFF, "delay"), placeholder: "delay" } };
const popover = (page) => page.getByRole("dialog", { name: "Rename symbol" });

const hints = surface("code-parameters", "Parameter hints");
const SIGNATURES = [
  {
    label: "backoff(clock: Clock, options?: Partial<BackoffOptions>): Backoff",
    documentation: markdown(`Starts at \`first\`. See [Exponential backoff](https://en.wikipedia.org/wiki/Exponential_backoff).`),
    parameters: [{ label: "clock: Clock", documentation: "Tells the time and gives random numbers." }, { label: "options?: Partial<BackoffOptions>" }],
  },
  { label: "backoff(options: BackoffOptions): Backoff", parameters: [{ label: "options: BackoffOptions" }] },
];
const hinting = (signatures) => ({ "textDocument/signatureHelp": { signatures, activeSignature: 0, activeParameter: 0 } });

const calls = surface("code-calls", "Call hierarchy menu");
const node = (path, name, kind, words, nth) => ({
  name,
  kind,
  uri: `file://${NYTE}/${path}`,
  range: span(path, words, nth),
  selectionRange: span(path, words, nth),
});
const NEXT = node(BACKOFF, "next", 6, "next()");
const calling = (incoming, outgoing) => ({
  "textDocument/prepareCallHierarchy": [NEXT],
  "callHierarchy/incomingCalls": incoming,
  "callHierarchy/outgoingCalls": outgoing,
});
const INCOMING = [
  { from: node(SOCKET, "reconnect", 6, "reconnect(): void"), fromRanges: [span(SOCKET, "next()")] },
  {
    from: node("src/connect/backoff.test.ts", 'test("doubles up to the limit") callback', 12, 'test("doubles'),
    fromRanges: [span("src/connect/backoff.test.ts", "next()")],
  },
];
const OUTGOING = [{ to: node("src/connect/clock.ts", "random", 6, "random()"), fromRanges: [span(BACKOFF, "random()")] }];

const message = surface("code-message", "Caret message");
const peek = (state, targets, rest) =>
  mainWindow({
    name: `code-peek${state}`,
    surface: "desktop-workbench/Definition peek",
    tabs: [{ ...benchTab("file_socket", "file", { path: `${NYTE}/${SOCKET}` }), slot: "editor" }],
    server: { call: { "language.request": language({ "textDocument/definition": targets }) } },
    steps: at(12, "backoff", "Alt+Space", { wait: 700 }),
    ...rest,
  });

export default [
  intel("", {
    doc: "With the primary key held, the name under the pointer is a link to its definition.",
    steps: async (page) => {
      await caret(page, 17, "BackoffOptions", { hover: true });
      await page.keyboard.down("Meta");
      await page.waitForTimeout(150);
    },
    actions: Object.fromEntries(shortcuts.split(" ").map((name) => [`intel.${name}`, null])),
  }),
  intel("-snippet", {
    answers: {
      "textDocument/completion": [
        { label: "backoff", kind: 3, detail: "function", insertTextFormat: 2, insertText: "backoff(${1:clock}, { first: ${2:250} })$0" },
      ],
      "completionItem/resolve": null,
    },
    doc: "Tab moves between a snippet's placeholders. Escape ends it.",
    steps: async (page) => {
      await typing("back")(page);
      await page.keyboard.press("Enter");
      await page.waitForTimeout(300);
    },
  }),

  completions("", {
    answers: offered,
    steps: typing("this."),
    actions: {
      "completions.pick": (page) => page.getByRole("option", { name: /next/u }),
      "completions.link": (page) => list(page).getByRole("link", { name: /^RFC 6455/u }),
      "completions.accept-key": null,
      "completions.move-key": null,
      "completions.close-key": null,
    },
  }),
  completions("-list", {
    answers: { "textDocument/completion": MEMBERS.map(({ label, kind, sortText }) => ({ label, kind, sortText })), "completionItem/resolve": null },
    steps: typing("this."),
  }),
  completions("-deprecated", {
    answers: offered,
    steps: async (page) => {
      await typing("this.")(page);
      for (let step = 0; step < 3; step += 1) await page.keyboard.press("ArrowDown");
    },
  }),
  completions("-empty", { answers: { "textDocument/completion": [] }, steps: at(25, "delay", "Control+Space") }),

  hover("", {
    answers: { "textDocument/hover": { contents: DOCS } },
    steps: pointing(22, "next"),
    doc: "A link to a file loses its address here, so only web links open.",
    actions: { "hover.link": (page) => page.getByRole("link", { name: /^RFC 6455/u }) },
  }),
  hover("-diagnostics", {
    answers: {
      "textDocument/hover": {
        contents: markdown("```typescript\n(method) Math.round(x: number): number\n```\nReturns a supplied numeric expression rounded to the nearest integer."),
      },
      "textDocument/codeAction": FIXES,
    },
    server: wrong,
    steps: pointing(28, "round"),
    actions: { "hover.fix": button("Convert to number"), "hover.more-fixes": button("More Fixes…") },
  }),
  hover("-checking-fixes", { answers: { "textDocument/hover": null }, server: wrong, steps: pointing(28, "round") }),
  hover("-applying", {
    answers: { "textDocument/hover": null, "textDocument/codeAction": FIXES },
    server: wrong,
    steps: pointing(28, "round", (page) => button("Convert to number")(page).click()),
  }),

  locations("", {
    answers: { "textDocument/references": USES },
    tab: SOCKET,
    steps: at(12, "backoff", "Shift+F12", { wait: 500 }),
    actions: { "locations.pick": (page) => page.getByRole("menuitem", { name: /this\.retry = backoff\(clock\)/u }) },
  }),
  locations("-loading", {
    answers: { "textDocument/references": USES },
    server: { call: { "documents.read": undefined, "files.read": undefined } },
    tab: SOCKET,
    steps: at(12, "backoff", "Shift+F12", { wait: 500 }),
  }),
  locations("-definitions", {
    answers: { "textDocument/definition": [place("src/connect/clock.ts", "Clock"), place("src/connect/clock.ts", "systemClock")] },
    steps: at(16, "Clock", "F12", { wait: 500 }),
  }),

  peek("", [place(BACKOFF, "backoff(")], { actions: { "peek.edit": (page) => page.getByRole("button", { name: /^Edit Source/u }) } }),
  peek("-many", [place(BACKOFF, "backoff("), place("src/connect/clock.ts", "systemClock")], {
    actions: { "peek.previous": button("Previous definition"), "peek.next": button("Next definition") },
  }),

  actions("", {
    answers: { "textDocument/codeAction": REFACTORS },
    server: wrong,
    steps: at(28, "round", "Meta+Period", { wait: 400 }),
    actions: { "code-actions.pick": (page) => page.getByRole("menuitem", { name: "Convert to number" }) },
  }),
  actions("-applying", {
    answers: { "textDocument/codeAction": REFACTORS },
    server: wrong,
    steps: at(28, "round", "Meta+Period", { wait: 400, then: (page) => page.getByRole("menuitem", { name: "Convert to number" }).click() }),
  }),

  rename("", {
    answers: renaming,
    steps: at(25, "delay", "F2", { wait: 400 }),
    actions: {
      "rename-symbol.name": (page) => page.getByRole("textbox", { name: "New symbol name" }),
      "rename-symbol.confirm": (page) => popover(page).getByRole("button", { name: "Rename" }),
      "rename-symbol.cancel": (page) => popover(page).getByRole("button", { name: "Cancel" }),
    },
  }),
  rename("-busy", {
    answers: renaming,
    steps: at(25, "delay", "F2", {
      wait: 400,
      then: async (page) => {
        await page.keyboard.type("wait");
        await page.keyboard.press("Enter");
      },
    }),
  }),

  hints("", {
    answers: hinting(SIGNATURES),
    tab: SOCKET,
    steps: at(12, "clock", "Meta+Shift+Space", { wait: 400 }),
    actions: {
      "parameters.previous": button("Previous Signature"),
      "parameters.next": button("Next Signature"),
      "parameters.link": (page) =>
        page
          .getByRole("dialog", { name: "Parameter hints" })
          .or(page.getByLabel("Parameter hints"))
          .getByRole("link", { name: /^Exponential backoff/u }),
    },
  }),
  hints("-one", { answers: hinting(SIGNATURES.slice(1)), tab: SOCKET, steps: at(12, "clock", "Meta+Shift+Space", { wait: 400 }) }),

  calls("", {
    answers: calling(INCOMING, OUTGOING),
    steps: at(22, "next", "Shift+Alt+KeyH", { wait: 400 }),
    actions: {
      "calls.pick": (page) => page.getByRole("menuitem", { name: /reconnect/u }),
      "calls.switch": (page) => page.getByRole("menuitem", { name: "Show Outgoing Calls" }),
    },
  }),
  calls("-outgoing", {
    answers: calling(INCOMING, OUTGOING),
    steps: at(22, "next", "Shift+Alt+KeyH", {
      wait: 400,
      then: async (page) => {
        await page.getByRole("menuitem", { name: "Show Outgoing Calls" }).click();
        await page.waitForTimeout(300);
      },
    }),
    actions: { "calls.switch": (page) => page.getByRole("menuitem", { name: "Show Incoming Calls" }) },
  }),
  calls("-no-callers", { answers: calling([], []), steps: at(22, "next", "Shift+Alt+KeyH", { wait: 400 }) }),
  calls("-no-calls", {
    answers: calling([], []),
    steps: at(22, "next", "Shift+Alt+KeyH", {
      wait: 400,
      then: async (page) => {
        await page.getByRole("menuitem", { name: "Show Outgoing Calls" }).click();
        await page.waitForTimeout(300);
      },
    }),
  }),

  message("", { tab: SOCKET, steps: at(12, "backoff", "Shift+F12", { wait: 500 }), actions: { "caret-message.close": null } }),
  message("-empty", { answers: { "textDocument/codeAction": [] }, steps: at(25, "delay", "Meta+Period", { wait: 400 }) }),
  message("-error", {
    answers: { "textDocument/references": { error: "typescript-language-server exited with status 1" } },
    tab: SOCKET,
    steps: at(12, "backoff", "Shift+F12", { wait: 400 }),
  }),
];
