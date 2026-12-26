import { execFile } from "node:child_process";
import { mkdir, realpath, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { promisify } from "node:util";
import type { IdChat } from "@nyte-ai/sdk/server";
import type { BenchApp } from "./bench-app.ts";
import {
  captureAfter,
  closeWindow,
  footprint,
  now,
  readyWindow,
  rendererPid,
  setPrefix,
  waitFor,
} from "./bench-driver.ts";
import type { Context } from "./bench-driver.ts";
import { scratchFolder } from "./bench-server.ts";
import { spread } from "./window-report.ts";
import type { Spread } from "./window-report.ts";

const execute = promisify(execFile);

export interface CodeReport {
  /** What was seen at each step, in the order the steps were taken. */
  readonly seen: readonly { readonly step: string; readonly shows: string }[];
  readonly open: {
    readonly ms: Spread;
    /** The calls the window makes for each file it opens, and those it makes once. */
    readonly eachFile: Readonly<Record<string, number>>;
    readonly once: Readonly<Record<string, number>>;
  };
  readonly footprintMB: {
    readonly before: number;
    readonly stopped?: number;
    readonly ended?: number;
  };
}

const PLAIN = 20;

const FILES: Readonly<Record<string, string>> = {
  "go.mod": "module example.com/till\n\ngo 1.24\n",
  "shop/price.go": `package shop

import "fmt"

type Item struct {
	Name  string
	Cents int
}

func Total(items []Item, discount int) int {
	sum := 0
	for i, item := range items {
		line := item.Cents
		if i > 0 {
			line -= line * discount / 100
		}
		sum += line
	}
	fmt.Println("total", sum)
	return sum
}
`,
  "shop/price_test.go": `package shop

import "testing"

func TestTotal(t *testing.T) {
	items := []Item{{"tea", 450}, {"cup", 1200}, {"spoon", 300}}
	if got := Total(items, 10); got != 1800 {
		t.Errorf("Total = %d, want 1800", got)
	}
}

func TestTotalIsWrong(t *testing.T) {
	if got := Total(nil, 10); got != 1 {
		t.Errorf("Total = %d, want 1", got)
	}
}
`,
  "web/package.json": `{ "type": "module", "scripts": { "test": "node --test" } }\n`,
  "web/price.ts": `export function total(prices: number[], discount: number): number {
  let sum = 0;
  for (const [index, price] of prices.entries()) {
    sum += index > 0 ? price - (price * discount) / 100 : price;
  }
  return sum;
}
`,
  "web/cart.ts": `import { total } from "./price.ts";

const prices: number[] = [450, 1200];

console.log("total", total(prices, 10));
`,
  ...Object.fromEntries(
    Array.from({ length: PLAIN }, (_, index) => [
      `plain/file${String(index)}.go`,
      `package plain\n\nfunc F${String(index)}() int {\n\treturn ${String(index)}\n}\n`,
    ]),
  ),
};

const HELPERS = `(() => {
  const all = (selector) => [...document.querySelectorAll(selector)].filter((one) => one.closest("[hidden]") === null);
  const editor = (scope = document) => {
    for (const element of scope.querySelectorAll("*")) {
      const inner = element.shadowRoot;
      if (inner === null || element.closest("[hidden]") !== null) continue;
      if (inner.querySelector("[data-line]") !== null) return inner;
      const deeper = editor(inner);
      if (deeper !== null) return deeper;
    }
    return null;
  };
  const named = (label) => all("button").find((one) => one.ariaLabel === label || one.textContent.trim() === label);
  const calls = [];
  const send = WebSocket.prototype.send;
  WebSocket.prototype.send = function (data) {
    const text = typeof data === "string" ? data : new TextDecoder("latin1").decode(data);
    const method = /[a-z]+\\.[a-z_]+(?=\\{|$)/u.exec(text)?.[0];
    if (method !== undefined) calls.push(method);
    return send.call(this, data);
  };
  window.codeBench = {
    calls,
    all,
    named,
    cell: (line) => editor()?.querySelector('[data-column-number="' + line + '"]') ?? undefined,
    text: () => editor()?.querySelector("[data-content]")?.textContent ?? editor()?.textContent ?? "",
    texts: (selector) => all(selector).map((one) => one.innerText.trim()).filter((one) => one !== ""),
    lane: (kind) => [...(editor()?.querySelectorAll("slot[data-nyte-" + kind + "]") ?? [])].flatMap((slot) =>
      slot.assignedElements().map((held) => slot.closest("[data-column-number]").getAttribute("data-column-number") + " " + held.querySelector("button")?.ariaLabel)),
  };
  return true;
})()`;

function counted(calls: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};

  for (const call of calls.toSorted()) counts[call] = (counts[call] ?? 0) + 1;

  return counts;
}

/**
 * Drives Nyte Code's tests and debugger as the owner does, in the real window against the real
 * server, `go`, `dlv` and `node`. js-debug is downloaded by the panel's own button.
 */
export async function codeSession(
  context: Context,
  app: BenchApp,
  main: number,
): Promise<CodeReport> {
  const { owner } = context.server;
  const folder = await realpath(await scratchFolder("code-"));
  const seen: { step: string; shows: string }[] = [];
  const note = (step: string, shows: string): void => {
    seen.push({ step, shows });
    console.log(`code, ${step}: ${shows}`);
  };

  for (const [path, text] of Object.entries(FILES)) {
    await mkdir(dirname(join(folder, path)), { recursive: true });
    await writeFile(join(folder, path), text);
  }
  const chat: IdChat = `chat_${crypto.randomUUID()}`;

  await owner.call("chats.create", { id: chat, folder, title: "Fix the total" });

  const openFile = (path?: string): Promise<unknown> =>
    app.inPage(
      main,
      `window.nyteCode.open(${JSON.stringify(folder)}${path === undefined ? "" : `, ${JSON.stringify({ path: join(folder, path) })}`})`,
    );

  await setPrefix(app, "code");
  await openFile();
  const { record } = await readyWindow(app, "code", ["files"]);
  const page = record.id;
  const read = <R>(expression: string): Promise<R> => app.inPage<R>(page, expression);
  const until = (expression: string, what: string): Promise<true> =>
    waitFor(
      async () => ((await read<boolean>(`Boolean(${expression})`)) ? true : undefined),
      what,
      60_000,
    );
  const press = async (keyCode: string, modifiers: "shift"[] = []): Promise<void> => {
    await app.evaluate(
      ({ webContents }, key) => {
        const target = webContents.fromId(key.page);

        target?.focus();
        target?.sendInputEvent({ type: "keyDown", keyCode: key.keyCode, modifiers: key.modifiers });
        if (key.keyCode.length === 1 || key.keyCode === "Return") {
          target?.sendInputEvent({
            type: "char",
            keyCode: key.keyCode === "Return" ? "\r" : key.keyCode,
          });
        }
        target?.sendInputEvent({ type: "keyUp", keyCode: key.keyCode, modifiers: key.modifiers });
      },
      { page, keyCode, modifiers },
    );
  };
  const type = async (words: string): Promise<void> => {
    for (const character of words) await press(character);
  };
  const shot = (name: string): Promise<string | undefined> =>
    captureAfter(app, page, `code-${name}`, 200);
  const panel = (name: string): Promise<string> =>
    read<string[]>(`codeBench.texts('[aria-label="${name}"] header [role="status"]')`).then(
      (held) => held.join(" ").replaceAll("\n", " "),
    );
  const status = `codeBench.texts('footer [role="status"]').join()`;
  const showFile = async (path: string, text: string): Promise<void> => {
    await openFile(path);
    await until(`codeBench.text().includes(${JSON.stringify(text)})`, path);
  };

  try {
    await read(HELPERS);
    await sleep(1500);

    const opened: number[] = [];

    await showFile("plain/file0.go", "func F0()");
    await sleep(1000);
    const once = counted(await read<string[]>("codeBench.calls.splice(0)"));

    for (let index = 1; index < PLAIN; index += 1) {
      const started = now();

      await openFile(`plain/file${String(index)}.go`);
      opened.push(
        (await read<number>(
          `new Promise((done) => {
            const look = () => codeBench.text().includes("func F${String(index)}()")
              ? done(performance.timeOrigin + performance.now())
              : requestAnimationFrame(look);
            look();
          })`,
        )) - started,
      );
      await sleep(300);
    }
    await sleep(1000);
    const each = counted(await read<string[]>("codeBench.calls.splice(0)"));
    const eachFile = Object.fromEntries(
      Object.entries(each).map(([method, count]) => [
        method,
        Math.round((count / (PLAIN - 1)) * 100) / 100,
      ]),
    );
    const open = { ms: spread(opened), eachFile, once };

    note("opening a file", JSON.stringify(open));
    await showFile("shop/price_test.go", "TestTotalIsWrong");
    await until(`codeBench.lane("test").length === 2`, "the controls of the tests");
    note("a control at each test", (await read<string[]>(`codeBench.lane("test")`)).join(" | "));
    await read(`codeBench.all("[slot='nyte-test-5'] button")[0].click()`);
    await until(`codeBench.lane("test")[0].includes("passed")`, "the test to pass");
    note("Run TestTotal", (await read<string[]>(`codeBench.lane("test")`)).join(" | "));
    await until(`codeBench.named("Run Tests") !== undefined`, "the run to end");
    await read(`codeBench.named("Run Tests").click()`);
    await until(
      `codeBench.texts('[aria-label="Tests"] header [role="status"]').join().includes("1 failed")`,
      "the run of the file",
    );
    note("Run Tests", await panel("Tests"));
    await until(
      `codeBench.all("[slot^='annotation'] [data-review-ui] [role=group]").length === 1`,
      "the failure at its line",
    );
    note(
      "the failure at its line",
      (
        await read<string[]>(
          `codeBench.texts("[slot^='annotation'] [data-review-ui] [role=group]")`,
        )
      )
        .join(" | ")
        .replaceAll("\n", " "),
    );
    await shot("tests");
    await read(`codeBench.named("Run with Coverage").click()`);
    await until(`codeBench.all('[aria-label="Coverage"] button').length > 0`, "the coverage");
    note(
      "Run with Coverage",
      (await read<string[]>(`codeBench.texts('[aria-label="Coverage"] [data-slot="row"]')`))
        .join(" | ")
        .replaceAll("\n", " "),
    );
    await read(`codeBench.named("Clear Coverage").click()`);

    const pid = await rendererPid(app, page);
    const megabytes = async (): Promise<number> => {
      const bytes = await footprint(pid);

      if (bytes === null) throw new Error("`footprint` can't read the code window's process");

      return Math.round(bytes / 104_857.6) / 10;
    };
    const before = await megabytes();

    if (
      !(await read<boolean>(
        `codeBench.texts("footer button").some((one) => one.startsWith("Debug"))`,
      ))
    ) {
      await closeWindow(app, page);

      return { seen, open, footprintMB: { before } };
    }
    await showFile("shop/price.go", "func Total");
    await read(
      `codeBench.cell(17).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }))`,
    );
    await until(`codeBench.all("[slot='nyte-debug-17'] button").length === 1`, "the lane");
    await read(`codeBench.all("[slot='nyte-debug-17'] button")[0].click()`);
    await until(
      `codeBench.lane("debug").some((one) => one.startsWith("17 Clear"))`,
      "a breakpoint",
    );
    await showFile("shop/price_test.go", "TestTotalIsWrong");
    await until(`codeBench.lane("test").length === 2`, "the controls of the tests");
    for (let line = 1; line < 7; line += 1) await press("Down");
    await press("F5");
    await until(`${status}.includes("stopped at price.go:17")`, "the stop");
    note("F5 in a test", await panel("Debug"));
    note(
      "the stop",
      (await read<string[]>(`codeBench.texts('[aria-label="Variables"] [data-slot="row"]')`))
        .join(" | ")
        .replaceAll("\n", ""),
    );
    const stopped = await megabytes();

    await shot("stopped");
    await press("F10");
    await until(`${status}.includes("price.go:12")`, "the step");
    note("F10", await panel("Debug"));
    await read(`codeBench.all('input[aria-label^="Evaluate"]')[0].focus()`);
    await type("sum*2");
    await press("Return");
    await until(`codeBench.texts('[role="log"]').join().includes("900")`, "the value");
    note(
      "evaluate sum*2",
      (await read<string[]>(`codeBench.texts('[role="log"]')`)).join().replaceAll("\n", " "),
    );
    await press("F9");
    await press("F5", ["shift"]);
    await until(
      `codeBench.texts('[aria-label="Debug"] header').join().includes("Ended by you")`,
      "the end",
    );
    note("Shift-F5", await panel("Debug"));
    const ended = await megabytes();

    await showFile("web/cart.ts", "const prices");
    await until(
      `codeBench.named("Debug cart.ts") !== undefined`,
      "the button that debugs the file",
    );
    await read(`codeBench.named("Debug cart.ts").click()`);
    await until(`codeBench.texts('[aria-label="Install js-debug"]').length === 1`, "the offer");
    note(
      "js-debug is missing",
      (await read<string[]>(`codeBench.texts('[aria-label="Install js-debug"]')`))
        .join()
        .replaceAll("\n", " "),
    );
    await showFile("web/price.ts", "export function total");
    await read(
      `codeBench.cell(2).dispatchEvent(new PointerEvent("pointermove", { bubbles: true, composed: true }))`,
    );
    await until(`codeBench.all("[slot='nyte-debug-2'] button").length === 1`, "the lane");
    await read(`codeBench.all("[slot='nyte-debug-2'] button")[0].click()`);
    await read(`codeBench.all('[aria-label="Install js-debug"] button')[0].click()`);
    await until(`${status}.includes("stopped at price.ts:2")`, "the stop in the script");
    note("js-debug is downloaded and the script stops", await panel("Debug"));
    await shot("script");

    const kept = await owner.call("debug.launch", {
      folder,
      chat,
      kind: "test",
      path: "shop",
      run: "^TestTotal$",
      keep: true,
      breakpoints: [{ path: "shop/price.go", line: 11 }],
    });
    const session = kept.session?.id ?? "";

    await until(`${status}.includes("1 program stopped")`, "the chat's program in the status bar");
    note("a chat leaves a program stopped", await read<string>(status));
    await read(
      `codeBench.all('[aria-label="Programs under the debugger"] [data-slot="row-primary"]')[0].click()`,
    );
    await until(`${status}.includes("stopped at price.go:11")`, "the chat's program");
    await press("F10");
    await until(`${status}.includes("stopped at price.go:12")`, "the step in the chat's program");
    note("the owner steps it", await panel("Debug"));
    await shot("chat");
    note(
      "the chat's next command",
      await owner.call("debug.next", { session, chat }).then(
        () => "was done",
        (cause: unknown) => String(cause),
      ),
    );
    await owner.call("debug.stop", { session, chat });
    await closeWindow(app, page);
    const left = await waitFor(async () => {
      const { sessions } = await owner.call("debug.list", {});

      return sessions.length === 0 ? "no program" : undefined;
    }, "the program of the window that closed to end");

    const processes = await execute("pgrep", ["-f", folder]).then(
      ({ stdout }) => stdout.trim().split("\n").length,
      () => 0,
    );

    note(
      "closing the window with the script stopped leaves",
      `${left} and ${String(processes)} processes`,
    );

    return { seen, open, footprintMB: { before, stopped, ended } };
  } catch (cause) {
    await shot("failed").catch(() => undefined);
    throw cause;
  } finally {
    await setPrefix(app, "session");
    for (const { id } of (await owner.call("debug.list", {})).sessions) {
      await owner.call("debug.stop", { session: id });
    }
    await rm(folder, { recursive: true, force: true });
  }
}

export function codeLines({ seen, open, footprintMB }: CodeReport): readonly string[] {
  return [
    "tests and the debugger in Nyte Code:",
    ...seen.slice(1).map(({ step, shows }) => `  ${step}: ${shows}`),
    `  opening a file: ${JSON.stringify(open.ms)}; for each ${JSON.stringify(open.eachFile)}; once ${JSON.stringify(open.once)}`,
    `  window's footprint: ${String(footprintMB.before)} MB${
      footprintMB.stopped === undefined
        ? ""
        : `, ${String(footprintMB.stopped)} MB with a program stopped, ${String(footprintMB.ended)} MB once it ended`
    }`,
  ];
}
