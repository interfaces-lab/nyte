// Terminals inside the Nyte Code window.
import { button, codeWindow, SHELL, SHELLS } from "../samples/code.mjs";

const PROMPT = SHELL.slice(0, SHELL.indexOf("pnpm"));
const terminal = (state, { needs = { terminal: { output: SHELL } }, call = SHELLS, then, ...rest } = {}) =>
  codeWindow({
    name: `code-terminal${state}`,
    surface: "desktop-workbench/Code terminal",
    needs,
    server: { call },
    steps: async (page) => {
      await page.keyboard.press("Control+Backquote");
      await page.waitForTimeout(1200);
      await then?.(page);
    },
    pictures: ["canvas"],
    actions: {},
    ...rest,
  });

export default [
  terminal("", {
    actions: {
      "code-terminal.input": (page) => page.getByRole("textbox", { name: "Terminal input" }),
      "code-terminal.copy-key": null,
      "code-terminal.select": null,
      "code-terminal.link": null,
      "code-terminal.scroll": null,
    },
  }),
  terminal("-starting", { call: { ...SHELLS, "terminals.start": undefined } }),
  terminal("-exited", { needs: { terminal: { output: `${PROMPT}exit\r\n`, exit: 0 } }, actions: { "code-terminal.restart": button("Restart") } }),
  terminal("-exited-code", { needs: { terminal: { output: `${PROMPT}exit 130\r\n`, exit: 130 } } }),
  terminal("-failed", { call: { ...SHELLS, "terminals.start": { error: "fork/exec /bin/zsh: resource temporarily unavailable" } }, actions: { "code-terminal.restart": button("Restart") } }),
  terminal("-hidden", { then: (page) => button("Hide terminal")(page).first().click(), doc: "Hidden shells keep running and come back with the toggle." }),
];
