// The Terminal tab in the main window's workbench, for a shell and for a command an agent runs, and its close dialog.
import { NYTE } from "../sample.mjs";
import { benchTab, button, mainWindow, refuse, SHELL, SHELLS } from "../samples/code.mjs";

const shell = benchTab("tab_shell", "terminal", { owner: "user" }, { terminal: "term_1" });
const record = (rest = {}) => ({ id: "term_1", folder: NYTE, columns: 96, rows: 28, pid: 4120, busy: false, started_at: 1767268500, ...rest });
const listed = (...terminals) => ({ "terminals.watch": { cursor: "1", terminals } });
const JOB = "pnpm --dir packages/sdk test --watch";
const OUTPUT = SHELL.slice(SHELL.indexOf("\r\n") + 2, SHELL.indexOf("212ms") + 5);
const OSC = "\u001b]7501;";

const terminal = (state, { output = SHELL, lane = {}, call = {}, watch = {}, then, wait = 1100, ...rest } = {}) =>
  mainWindow({
    name: `terminal-tab${state}`,
    surface: "desktop-workbench/Terminal tab",
    tabs: [shell],
    needs: { terminal: { output, ...lane } },
    server: { watch: { ...listed(record()), ...watch }, call: { ...SHELLS, ...call } },
    pictures: ["canvas"],
    steps: async (page) => {
      await page.waitForTimeout(wait);
      await then?.(page);
    },
    ...rest,
  });
const work = { id: "term_2", app: "job", title: JOB, chat: "chat_retry", run: "run_retry", state: "working", actions: [{ id: "stop", label: "Stop" }] };
const job = (state, { then, watch, open = true, ...rest } = {}) =>
  terminal(state, {
    output: OUTPUT,
    tabs: [],
    watch: { ...listed(record({ id: "term_2", command: JOB, chat: "chat_retry", busy: true })), "activity.watch": { records: [work] }, ...watch },
    then: async (page) => {
      if (open) {
        await page.getByTitle("Terminals", { exact: true }).click();
        await button(`Open ${JOB}`)(page).click();
        await page.waitForTimeout(1200);
      }
      await then?.(page);
    },
    ...rest,
  });
const input = (name) => (page) => page.getByRole("textbox", { name, exact: true });

const close = (state, { then, ...rest } = {}) => ({
  ...terminal(state, {
    watch: listed(record({ busy: true })),
    then: async (page) => {
      await page.getByRole("tab", { name: "Terminal", exact: true }).first().hover();
      await page.waitForTimeout(200);
      await button("Close Terminal tab")(page).first().click();
      await page.waitForTimeout(300);
      await then?.(page);
    },
    ...rest,
  }),
  name: `terminal-close${state}`,
  surface: "desktop-workbench/Close terminal dialog",
});
const dialog = (page) => page.getByRole("alertdialog");

export default [
  terminal("", {
    output: `${Array.from({ length: 48 }, (_, index) => `reconnect ${String(index + 1).padStart(2)}  waited ${String(Math.min(250 * 2 ** (index % 8), 30_000))} ms\r\n`).join("")}${SHELL}`,
    actions: {
      "terminal.input": input("Terminal input"),
      "terminal.scrollbar": (page) => page.getByRole("region", { name: "Terminal" }).locator('canvas ~ [aria-hidden="true"], [aria-hidden="true"]:has(> div:only-child)').last(),
      "terminal.copy-key": null,
      "terminal.line-edit-keys": null,
      "terminal.select": null,
      "terminal.link": null,
      "terminal.scroll": null,
    },
  }),
  terminal("-starting", { call: { "terminals.start": undefined } }),
  terminal("-sized-elsewhere", { lane: { owner: "Sam's iPhone" }, actions: { "terminal.fit": button("Fit to Window") } }),
  terminal("-exited", { output: SHELL.slice(0, SHELL.indexOf("pnpm")) + "exit\r\n", lane: { exit: 0 }, actions: { "terminal.restart": button("Restart Terminal") } }),
  terminal("-exited-code", { output: SHELL.slice(0, SHELL.indexOf("pnpm")) + "exit 130\r\n", lane: { exit: 130 } }),
  terminal("-failed", { call: { "terminals.start": { error: "fork/exec /bin/zsh: resource temporarily unavailable" } }, wait: 500, actions: { "terminal.retry": button("Try Again") } }),
  terminal("-program-working", { output: `${SHELL}${OSC}state=working:id=claude:title=Q2xhdWRl:progress=40\u001b\\` }),
  terminal("-program-waiting", { output: `${SHELL}${OSC}state=blocked:kind=permission:id=claude:title=Q2xhdWRl\u001b\\` }),
  terminal("-program-failed", { output: `${SHELL}${OSC}state=error:id=claude:title=Q2xhdWRl\u001b\\` }),
  terminal("-program-done", { output: `${SHELL}${OSC}state=done:id=claude:title=Q2xhdWRl\u001b\\` }),
  terminal("-write-failed", {
    call: { "terminals.write": { error: "write /dev/ttys004: input/output error" } },
    then: async (page) => {
      await page.keyboard.type("ls");
      await page.waitForTimeout(400);
    },
  }),
  terminal("-start-failed", {
    tabs: [],
    call: { "terminals.start": { error: "fork/exec /bin/zsh: resource temporarily unavailable" } },
    doc: "No tab opens when a shell can't start.",
    then: async (page) => {
      await page.keyboard.press("Control+Shift+Backquote");
      await page.waitForTimeout(500);
    },
  }),

  job("-job-running", { actions: { "terminal.stop-job": button("Stop Command"), "terminal.input": input("Command output") } }),
  job("-job-stopping", { then: (page) => button("Stop Command")(page).click() }),
  job("-job-done", { lane: { exit: 0 }, watch: { "activity.watch": { records: [{ ...work, state: "done", actions: [] }] } } }),
  job("-job-failed", { lane: { exit: 1 }, watch: { "activity.watch": { records: [{ ...work, state: "error", actions: [] }] } } }),
  job("-job-missing", {
    then: async (page) => {
      await refuse(page, { "activity.act": ["not_found", "No such job"] });
      await button("Stop Command")(page).click();
      await page.waitForTimeout(300);
    },
  }),
  job("-stream-failed", {
    lane: { reset: true },
    then: async (page) => {
      await page.evaluate(() => (window.nyteScene.watch["terminals.watch"] = { cursor: "2", terminals: [] }));
      await page.waitForTimeout(3000);
    },
    actions: { "terminal.reconnect": button("Reconnect") },
  }),
  job("-output-failed", {
    lane: { broken: true },
    actions: { "terminal.retry-output": button("Try Again") },
  }),
  terminal("-unavailable", { tabs: [benchTab("tab_job", "terminal", { owner: "job" }, { terminal: "term_2" })], doc: "An agent's command from before the window opened." }),

  close("", {
    actions: {
      "terminal-close.cancel": (page) => dialog(page).getByRole("button", { name: "Cancel" }),
      "terminal-close.confirm": (page) => dialog(page).getByRole("button", { name: "Close Terminal" }),
    },
  }),
  close("-closing", {
    tabs: [shell, benchTab("tab_other", "terminal", { owner: "user" }, { terminal: "term_3" })],
    doc: "The tab has already gone while the shell ends. With no other tab, the panel and this dialog go with it.",
    call: { "terminals.stop": undefined },
    then: (page) => dialog(page).getByRole("button", { name: "Close Terminal" }).click(),
  }),
  close("-error", {
    call: { "terminals.stop": { error: "The server couldn't end this shell." } },
    then: async (page) => {
      await dialog(page).getByRole("button", { name: "Close Terminal" }).click();
      await page.waitForTimeout(400);
    },
  }),
];
