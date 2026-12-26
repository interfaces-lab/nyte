import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { open } from "@nyte-ai/sdk/connect";
import { localSocket } from "@nyte-ai/sdk/server/node";
import { afterAll, beforeAll, describe, expect, test, vi } from "vitest";
import { takesQuestions, underDebugger } from "./debug-program.ts";
import type { DebugProgram, DebugProgramState } from "./debug-program.ts";
import { programLabelNow } from "./debug-text.ts";
import { Debugger } from "./debugger.ts";
import type { DebugTarget } from "./debugger.ts";
import { TestRuns } from "./test-runs.ts";

const HOME = process.env["NYTE_DEBUG_LIVE"] ?? "";

const REPO = resolve(import.meta.dirname, "../../../../..");

const FILES: Readonly<Record<string, string>> = {
  "go.mod": "module example.com/shop\n\ngo 1.24\n",
  "price.go": `package shop

func Total(prices []int, discount int) int {
	sum := 0
	for i, price := range prices {
		if i > 0 {
			price -= price * discount / 100
		}
		sum += price
	}
	return sum
}
`,
  "price_test.go": `package shop

import "testing"

func TestTotal(t *testing.T) {
	if got := Total([]int{450, 1200}, 10); got != 1530 {
		t.Errorf("Total = %d, want 1530", got)
	}
}

func TestTotalOfNone(t *testing.T) {
	Total(nil, 10)
}
`,
  "web/package.json": `{ "type": "module", "scripts": { "test": "node --test" } }`,
  "web/price.ts": `export function total(prices: number[], discount: number): number {
  let sum = 0;
  for (const [index, price] of prices.entries()) {
    sum += index > 0 ? price - (price * discount) / 100 : price;
  }
  return sum;
}
`,
  "web/price.test.ts": `import assert from "node:assert/strict";
import test from "node:test";
import { total } from "./price.ts";

test("adds", () => {
  assert.equal(total([450], 0), 450);
});

test("adds up", () => {
  assert.equal(total([450, 1200], 10), 1530);
});
`,
  "web/cart.ts": `import { total } from "./price.ts";

const prices: number[] = [450, 1200];

console.log("total", total(prices, 10));
`,
};

describe.skipIf(HOME === "")(
  "the editor's debugger against a real server, dlv and js-debug (NYTE_DEBUG_LIVE names its home)",
  () => {
    const folder = realpathSync(mkdtempSync(join(tmpdir(), "nyte-debug-live-")));
    const connection = open(localSocket(join(HOME, "server", "nyte.sock")));

    beforeAll(async () => {
      vi.stubGlobal("window", new EventTarget());
      for (const [path, text] of Object.entries(FILES)) {
        mkdirSync(dirname(join(folder, path)), { recursive: true });
        writeFileSync(join(folder, path), text);
      }
      await vi.waitFor(() => expect(connection.state.get().kind).toBe("open"));
      await connection.call("debug.install", { adapter: "js-debug" });
    });

    afterAll(() => {
      connection.close();
      rmSync(folder, { recursive: true, force: true });
    });

    function state(program: DebugProgram, done: (now: DebugProgramState) => boolean) {
      return vi.waitFor(
        () => {
          const now = program.get();

          if (!done(now)) throw new Error(`The program is ${programLabelNow(now, false)}`);

          return now;
        },
        { timeout: 60_000, interval: 20 },
      );
    }

    async function debugged(
      input: Pick<DebugTarget, "path"> & {
        readonly root?: string;
        readonly test?: string;
        readonly at: { readonly path: string; readonly line: number };
        readonly evaluates: readonly [expression: string, pid: string];
      },
    ) {
      const root = input.root ?? folder;
      const runs = new TestRuns(connection, root);
      const stops: string[] = [];
      const debug = new Debugger({ connection, folder: root, documents: runs });
      const stop = debug.start((path, line) => stops.push(`${path}:${String(line)}`));

      try {
        await vi.waitFor(() => expect(debug.adapter(input.path)?.state).toBe("ready"));
        debug.breakpoints.set(input.at);
        const listed = (await runs.list(input.path))?.tests.find(({ name }) => name === input.test);
        const target: DebugTarget =
          input.test === undefined
            ? { kind: "program", path: input.path }
            : {
                kind: "test",
                path: input.path,
                test: { name: input.test, run: listed?.run ?? "not listed" },
              };

        await debug.launch(target);
        const program = debug.get().shown?.program;

        if (program === undefined) throw new Error(debug.get().launching?.why ?? "No program");
        const first = await state(program, takesQuestions);
        const place = programLabelNow(first, false);
        const [breakpoint] = debug.breakpoints.get().breakpoints;
        const status = debug.get().statuses.get(breakpoint?.id ?? "")?.state;

        await program.move("next");
        const stepped = await state(
          program,
          (now) => takesQuestions(now) && now.stop?.number === 2,
        );

        for (const expression of input.evaluates) await program.evaluate(expression);
        const values = program
          .get()
          .lines.flatMap((line) => (line.kind === "value" ? [line.value] : []));

        debug.breakpoints.remove(new Set([breakpoint?.id ?? ""]));
        await vi.waitFor(() => expect(program.get().session.breakpoints ?? []).toEqual([]));
        await program.move("continue");
        const ended = await state(program, (now) => !underDebugger(now));

        return {
          place,
          status,
          stepped: programLabelNow(stepped, false),
          value: values[0]?.value,
          pid: Number(values[1]?.value),
          ended: programLabelNow(ended, false),
          stops,
        };
      } finally {
        stop();
      }
    }

    const gone = (pid: number): boolean => {
      try {
        process.kill(pid, 0);

        return false;
      } catch {
        return true;
      }
    };

    test("a Go test", { timeout: 90_000 }, async () => {
      const { pid: _none, ...seen } = await debugged({
        path: "price_test.go",
        test: "TestTotal",
        at: { path: "price.go", line: 9 },
        evaluates: ["sum * 2", "0"],
      });

      expect(seen).toEqual({
        place: "Stopped at price.go:9 in shop.Total, breakpoint",
        status: "bound",
        stepped: "Stopped at price.go:5 in shop.Total, step",
        value: "900",
        ended: "Ended with exit code 0",
        stops: ["price.go:9", "price.go:5"],
      });
    });

    test("a test of node", { timeout: 90_000 }, async () => {
      const { pid, ...seen } = await debugged({
        path: "web/price.test.ts",
        test: "adds up",
        at: { path: "web/price.ts", line: 2 },
        evaluates: ["prices.length", "process.pid"],
      });

      expect(seen).toEqual({
        place: "Stopped at price.ts:2 in total, breakpoint",
        status: "bound",
        stepped: "Stopped at price.ts:3 in total, step",
        value: "2",
        ended: "Ended with exit code 0",
        stops: ["web/price.ts:2", "web/price.ts:3"],
      });
      expect(gone(pid)).toBe(true);
    });

    test("a TypeScript script", { timeout: 90_000 }, async () => {
      const { pid, ...seen } = await debugged({
        path: "web/cart.ts",
        at: { path: "web/price.ts", line: 2 },
        evaluates: ["prices.length", "process.pid"],
      });

      expect(seen).toEqual({
        place: "Stopped at price.ts:2 in total, breakpoint",
        status: "bound",
        stepped: "Stopped at price.ts:3 in total, step",
        value: "2",
        ended: "Ended with exit code 0",
        stops: ["web/price.ts:2", "web/price.ts:3"],
      });
      expect(gone(pid)).toBe(true);
    });

    test("a vitest test of packages/sdk", { timeout: 90_000 }, async () => {
      const path = "packages/sdk/test/server-patch.test.ts";
      const text = readFileSync(join(REPO, path), "utf8");
      const start = text.indexOf("const events", text.indexOf('const start = "héllo 👋";'));
      const { pid, stepped, ...seen } = await debugged({
        root: REPO,
        path,
        test: "string patches > cuts and appends in UTF-16 code units",
        at: { path, line: text.slice(0, start).split("\n").length },
        evaluates: ["start.length", "process.pid"],
      });

      expect(seen.status).toBe("bound");
      expect(stepped).toMatch(/^Stopped at server-patch\.test\.ts:\d+ in .*, step$/u);
      expect(seen.value).toBe("8");
      expect(seen.ended).toBe("Ended with exit code 0");
      expect(gone(pid)).toBe(true);
    });

    test(
      "a window that closes ends its own program and no chat's",
      { timeout: 90_000 },
      async () => {
        const chat = `chat_${crypto.randomUUID()}` as const;

        await connection.call("chats.create", { id: chat, folder, title: "Fix the total" });
        const runs = new TestRuns(connection, folder);
        const debug = new Debugger({ connection, folder, documents: runs });

        debug.start(() => undefined);
        await vi.waitFor(() => expect(debug.adapter("web/cart.ts")?.state).toBe("ready"));
        debug.breakpoints.set({ path: "web/price.ts", line: 2 });
        await debug.launch({ kind: "program", path: "web/cart.ts" });
        const own = debug.get().shown?.program;

        if (own === undefined) throw new Error("No program");
        await state(own, takesQuestions);
        const { session } = await connection.call("debug.launch", {
          folder,
          chat,
          kind: "test",
          path: ".",
          keep: true,
          breakpoints: [{ path: "price.go", line: 4 }],
        });

        if (session === undefined) throw new Error("No program of the chat");
        debug.open(session);
        const opened = debug.get().shown?.program;

        if (opened === undefined) throw new Error("The chat's program is not shown");
        await state(opened, takesQuestions);
        window.dispatchEvent(new Event("beforeunload"));
        await vi.waitFor(async () =>
          expect((await connection.call("debug.list", {})).sessions.map(({ id }) => id)).toEqual([
            session.id,
          ]),
        );
        await connection.call("debug.stop", { session: session.id });
      },
    );

    test("leaves no program behind", async () => {
      expect((await connection.call("debug.list", {})).sessions).toEqual([]);
    });
  },
);
