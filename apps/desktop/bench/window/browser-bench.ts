import { createServer } from "node:http";
import type { IdChat, IdRun } from "@nyte-ai/sdk/server";
import type { BenchApp } from "./bench-app.ts";
import { FOLDER, settledTurn } from "./bench-server.ts";
import { click, now, openChat, waitFor } from "./bench-driver.ts";
import type { Context } from "./bench-driver.ts";

/** What the agent's browser got wrong, and what ten controls cost one by one and in one call. */
export interface BrowserReport {
  readonly checks: number;
  /** Each check that failed, with what the browser said. */
  readonly failures: readonly string[];
  readonly tenCallsMs: number;
  readonly tenStepsMs: number;
}

const FRAME = `<button onclick="this.textContent = 'Framed hit'">Framed</button><input aria-label="Inner">`;

const page = (port: number): string => `<!doctype html><title>Fixture</title>
<style>.cover { position: relative } .cover div { position: absolute; inset: 0 }</style>
<div>Plain words</div><table><tr><td>Cell</td><td>42</td></tr></table>
<button style="position: fixed; right: 8px; top: 8px">Fixed</button><button style="visibility: hidden">Unseen</button>
<div role="tab" tabindex="0">A tab</div><details><summary>More</summary>x</details>
<label><input type="checkbox" checked>Subscribe</label><input aria-label="Email" onkeydown="if (event.key === 'Enter') said.textContent = 'sent ' + this.value">
<button disabled>Buy</button><select aria-label="Size"><option>Small</option><option>Large</option></select>
<div class="cover"><button>Under</button><div id="veil"></div></div>
<button ondblclick="said.textContent = 'double'">Twice</button>
<button onclick="said.textContent = confirm('sure?') ? 'yes' : 'no'">Confirm</button>
<button onclick="fetch('/slow').then((r) => r.text()).then((t) => { said.textContent = t })">Load</button>
<button onclick="throw new Error('it broke')">Break</button>
<x-shadow></x-shadow><p id="said">nothing yet</p>
<iframe title="Same" src="/frame"></iframe><iframe title="Cross" src="http://127.0.0.1:${String(port)}/frame"></iframe>
${Array.from({ length: 10 }, (_, index) => `<button aria-pressed="false" onclick="this.ariaPressed = 'true'">Ten ${String(index)}</button>`).join("")}
<div style="height: 2000px"></div><a href="/next">Far link</a><a href="/next" target="_blank">Own tab</a>
<script>customElements.define("x-shadow", class extends HTMLElement {
  connectedCallback() { this.attachShadow({ mode: "open" }).innerHTML = "<button>Shadowed</button>"; }
});</script>`;

const PAGES: Readonly<Record<string, string>> = {
  "/slow": "Loaded late",
  "/frame": FRAME,
  "/next": `<meta name="viewport" content="width=device-width"><title>Next</title><h1>Next page</h1>`,
  "/unsaved": `<meta name="viewport" content="width=device-width"><button>Edit</button><a href="/next">Away</a><script>onbeforeunload = (event) => event.preventDefault()</script>`,
};

async function servePage(): Promise<{ readonly port: number; close(): void }> {
  const server = createServer((req, res) => {
    const address = server.address();
    const port = address === null || typeof address === "string" ? 0 : address.port;

    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    setTimeout(() => res.end(PAGES[req.url ?? ""] ?? page(port)), req.url === "/slow" ? 400 : 0);
  });

  await new Promise<void>((listening) => server.listen(0, listening));
  const address = server.address();

  if (address === null || typeof address === "string") throw new Error("The page has no port");

  return { port: address.port, close: () => server.close() };
}

const PANELS = "document.querySelectorAll('section[aria-label=\"Browser\"]').length";

const SHARE = 'button[aria-label="Share with Agents"]';

/** Has an agent work a page with awkward controls in the app's own browser, and checks each answer. */
export async function browserSession(
  context: Context,
  app: BenchApp,
  main: number,
): Promise<BrowserReport> {
  const { server } = context;
  const site = await servePage();
  const origin = `http://localhost:${String(site.port)}`;
  const chat: IdChat = `chat_${crypto.randomUUID()}`;
  const failures: string[] = [];
  let checks = 0;
  let run: IdRun | undefined;
  let shown = "";

  const act = async (action: string, args: object = {}): Promise<string> => {
    if (run === undefined) throw new Error("No run");
    const said = await server.engine
      // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the server checks the action
      .call("browser.act", { chat, run, action, args } as never)
      .then(
        ({ text }) => text,
        (cause: unknown) => `Error: ${String(cause)}`,
      );

    if (action === "open" || action === "snapshot") shown = said;

    return said;
  };
  const ref = (text: string): string =>
    shown
      .split("\n")
      .findLast((line) => line.includes(text))
      ?.match(/\[(r\d+)\]/u)?.[1] ?? `(no ${text})`;
  const check = async (name: string, said: Promise<string>, ...wanted: string[]): Promise<void> => {
    const text = await said;
    const missing = wanted.filter((each) => !text.includes(each));

    checks += 1;
    if (missing.length > 0) {
      failures.push(`${name}: no ${missing.join(" or ")} in\n${text}`);
    }
  };

  try {
    await server.owner.call("chats.create", { id: chat, folder: FOLDER, title: "Browser" });
    await server.engine.turn(chat, "Start", settledTurn("browser", 0));
    await openChat(app, main, chat);

    let tenCallsMs = 0;
    let tenStepsMs = 0;

    const work = async (writer: { readonly id: IdRun }): Promise<void> => {
      run = writer.id;
      await check(
        "reads what the page shows",
        act("open", { url: origin }),
        "Plain words",
        '"42"',
        '"Fixed"',
        '"A tab"',
        '"More"',
        '"Subscribe" checked',
        '"Shadowed"',
        '"Buy" disabled',
        'iframe "Same"',
        'iframe "Cross"',
        '"Far link"',
      );
      await check("leaves out what is hidden", act("snapshot"), "Plain words");
      if (shown.includes("Unseen")) failures.push("a hidden button is in the snapshot");

      const tens = Array.from({ length: 10 }, (_, index) => ref(`Ten ${String(index)}`));
      const separately = now();

      for (const each of tens) await act("click", { ref: each });
      tenCallsMs = Math.round(now() - separately);
      await act("open", { url: `${origin}/?again` });
      const steps = Array.from({ length: 10 }, (_, index) => ({
        action: "click",
        ref: ref(`Ten ${String(index)}`),
      }));
      const together = now();

      await check(
        "ten clicks in one call",
        act("steps", { steps }),
        '"Ten 0" pressed',
        '"Ten 9" pressed',
      );
      tenStepsMs = Math.round(now() - together);

      await check(
        "a form in one call",
        act("steps", {
          steps: [
            { action: "type", ref: ref('"Email"'), text: "a@b.c" },
            { action: "type", ref: ref('"Email"'), text: "om" },
            { action: "type", ref: ref('"Size"'), text: "Large" },
            { action: "type", ref: ref('"Email"'), text: "new", clear: true, submit: true },
          ],
        }),
        'value="new"',
        'value="Large"',
        "sent new",
      );
      await check(
        "stops at a step that can't be done",
        act("steps", {
          steps: [
            { action: "click", ref: ref('"Subscribe"') },
            { action: "click", ref: ref('"Buy"') },
            { action: "click", ref: ref('"Twice"') },
          ],
        }),
        "Error",
        "Steps from 2 on weren't done",
        "is disabled",
        "checked=false",
      );
      await check("a covered button", act("click", { ref: ref('"Under"') }), "Error", "veil");
      await check("a double click", act("click", { ref: ref('"Twice"'), double: true }), "double");
      await check("a request", act("click", { ref: ref('"Load"') }), "Loaded late");
      await check("a page error", act("click", { ref: ref('"Break"') }), "it broke");
      await check("a dialog", act("click", { ref: ref('"Confirm"') }), "sure?", "dialog");
      await check("a page behind a dialog", act("snapshot"), "Error", "sure?");
      await check("an answered dialog", act("dialog", { accept: true }), "Clicked", '"yes"');
      await act("snapshot");
      await check(
        "a frame of another site",
        act("steps", {
          steps: [
            { action: "type", ref: ref('"Inner"'), text: "in" },
            { action: "press", key: "!" },
            { action: "click", ref: ref('"Framed"') },
          ],
        }),
        'value="in!"',
        "Framed hit",
      );
      await check(
        "a key back in the page",
        act("press", { ref: ref('"Email"'), key: "z" }),
        "newz",
      );
      const old = ref('"Twice"');

      await check("a link", act("click", { ref: ref('"Far link"') }), "/next", "Next page");
      await check("a ref of the last page", act("click", { ref: old }), "Error", "is gone");
      await act("open", { url: `${origin}/unsaved` });
      await act("click", { ref: ref('"Edit"') });
      await check("a page with unsaved changes", act("click", { ref: ref('"Away"') }), "Next page");
      await check("one page for every open", act("pages"), "Open pages: p1 ");

      if ((await act("pages")).includes("p2")) {
        failures.push("open made a page it wasn't asked for");
      }
      await check("back", act("navigate", { to: "back" }), "/unsaved", '"Edit"');
      await check("nowhere to go", act("navigate"), "Error", "needs a url");
      await check(
        "a page beside it",
        act("open", { url: `${origin}/next`, new: true }),
        "Next page",
      );
      await check("a closed page", act("close"), "Closed p2", "Open pages: p1 ");
      await waitFor(
        async () => ((await app.inPage<number>(main, PANELS)) === 1 ? true : undefined),
        "the closed page's tab to go",
      );
      await check("a page that is gone", act("snapshot", { page: "p2" }), "Error", "was not found");

      await act("open", { url: origin });
      await act("click", { ref: ref('"Own tab"') });
      const own = `section[aria-label="Browser"]:has(${SHARE})`;

      await waitFor(
        async () =>
          (await app.inPage<boolean>(main, `document.querySelector('${SHARE}') !== null`))
            ? true
            : undefined,
        "the owner's page",
      );
      await check("a tab the owner keeps", act("snapshot", { page: "t1" }), "Error", "not found");
      await click(app, main, SHARE);
      await waitFor(
        async () => ((await act("pages")).includes("t1") ? true : undefined),
        "the shared tab",
      );
      await check("a shared tab", act("snapshot", { page: "t1" }), "Next page");
      await check("the owner's to close", act("close", { page: "t1" }), "Error", "Only they can");

      await click(app, main, `${own} button[aria-label="Design Mode"]`);
      await click(app, main, `${own} button[aria-label="Screen and Appearance"]`);
      await waitFor(
        async () =>
          (await app.inPage<boolean>(
            main,
            `(() => {
              const phone = [...document.querySelectorAll('[role="menuitemradio"]')]
                .find((item) => item.textContent.startsWith("Phone"));
              phone?.click();
              return phone !== undefined;
            })()`,
          ))
            ? true
            : undefined,
        "the phone in the menu",
      );
      const screen = "[innerWidth, innerHeight, matchMedia('(pointer: coarse)').matches].join()";

      await waitFor(
        async () =>
          (await act("evaluate", { page: "t1", expression: screen })).includes("390,844,true")
            ? true
            : undefined,
        "the page at a phone's size",
      );
      await click(app, main, `${own} button[aria-label="Exit Design Mode"]`);
      await act("navigate", { page: "t1", url: `${origin}/unsaved` });
      await check(
        "a phone on another page",
        act("evaluate", { page: "t1", expression: screen }),
        "390,844,true",
      );
      await act("snapshot", { page: "t1" });
      await act("click", { page: "t1", ref: ref('"Edit"') });
      await check(
        "the owner's unsaved changes",
        act("navigate", { page: "t1", url: `${origin}/next` }),
        "Error",
        "hasn't saved",
      );
      await check("a reload over them", act("navigate", { page: "t1", to: "reload" }), "Error");
      await click(app, main, SHARE);
      await waitFor(
        async () => ((await act("pages")).includes("t1") ? undefined : true),
        "the tab to stop being shared",
      );
      await check("a tab no longer shared", act("snapshot", { page: "t1" }), "Error", "not found");
      await check("all its own pages", act("close", { all: true }), "No pages are open.");
    };

    await server.engine.turn(chat, "Try the page", (writer) =>
      work(writer).catch((cause: unknown) => {
        failures.push(`stopped after ${String(checks)} checks: ${String(cause)}`);
      }),
    );

    return { checks, failures, tenCallsMs, tenStepsMs };
  } finally {
    site.close();
  }
}
