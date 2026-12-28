import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("breakpoints are set in the gutter beside the tests, a test is debugged from a stop to its end, and a program that crashes, never stops, does not build, is a chat's, has no adapter or lost its server says so, against the server's recorded answers", async () => {
  const output = await testRenderer(new URL("./debug.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    older: {
      asked: [],
      lane: [],
      toggles: [],
      file: 0,
    },
    unused: ["debug.sessions", "debug.adapters"],
    breakpoints: {
      menuUnset: ["Set BreakpointF9", "Set Conditional Breakpoint…⇧F9"],
      menuSet: ["Edit Breakpoint…⇧F9", "Disable Breakpoint", "Clear BreakpointF9"],
      lane: [
        "5 Clear breakpoint on line 5",
        "18 Clear breakpoint on line 18, when i == 1",
        "20 Clear logpoint on line 20, logs sum={sum}",
        "26 Clear breakpoint on line 26, disabled",
      ],
      numbers: ["5", "18", "26"],
      kept: [
        {
          path: "shop/price.go",
          line: 20,
          log: "sum={sum}",
          text: 'fmt.Println("total", sum)',
        },
        {
          path: "shop/price.go",
          line: 18,
          condition: "i == 1",
          text: "sum += line",
        },
        {
          path: "shop/price.go",
          line: 5,
          text: "type Item struct {",
        },
        {
          path: "shop/price.go",
          line: 26,
          text: 'panic(fmt.Sprintf("negative total %d", n))',
          disabled: true,
        },
      ],
    },
    starting: {
      summary: "TestTotalStarting…",
      notes: [],
      output: "Nothing printed yet.",
      menu: ["Run Test", "Run Test with Coverage", "Debug Test"],
      asked: {
        folder: "/nyte-debug-test",
        kind: "test",
        path: "shop/price_test.go",
        run: "^TestTotal$",
        breakpoints: [
          {
            path: "shop/price.go",
            line: 20,
            log: "sum={sum}",
          },
          {
            path: "shop/price.go",
            line: 18,
            condition: "i == 1",
          },
          {
            path: "shop/price.go",
            line: 5,
          },
          {
            path: "shop/price_test.go",
            line: 8,
          },
        ],
        anyway: true,
        wait: 0,
        idle: 120,
      },
      both: {
        tests: ["8 Run TestTotal", "15 Run TestMust", "19 Run TestTogether"],
        debug: ["8 Clear breakpoint on line 8"],
      },
    },
    stopped: {
      summary: "TestTotalStopped at price.go:18 in shop.Total, breakpoint",
      notes: [
        "Not bound: price.go:5 (could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement).",
      ],
      output:
        'item.Name"cup"goneUnable to evaluate expression: could not find symbol value for gone',
      lines: ["18"],
      lane: [
        "5 Clear breakpoint on line 5, not bound: could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement",
        "18 Clear breakpoint on line 18, when i == 1, bound. The program is stopped here",
        "20 Clear logpoint on line 20, logs sum={sum}, bound",
        "26 Clear breakpoint on line 26, disabled",
      ],
      tab: "shop/price.go",
      stack: ["shop.Totalprice.go:18", "shop.TestTotalprice_test.go:10", "3 library frames"],
      threads: [
        "* [Go 5] shop.Total (Thread 16552347), stopped on breakpoint",
        "[Go 1] testing.(*T).Run",
        "[Go 2] runtime.gopark",
        "[Go 17] runtime.gopark",
        "[Go 18] runtime.gopark",
        "[Go 3] runtime.gopark",
        "[Go 4] runtime.gopark",
      ],
      variables: [
        'items []example.com/till/shop.Item = []shop.Item len: 3, cap: 3, [{Name: "tea", Cents: 450},{Name: "cup", Cents: 1200},{Name: "spoon", Cents: 300}]',
        '[0] example.com/till/shop.Item = shop.Item {Name: "tea", Cents: 450}',
        '[1] example.com/till/shop.Item = shop.Item {Name: "cup", Cents: 1200}',
        'Name string = "cup"',
        "Cents int = 1200",
        '[2] example.com/till/shop.Item = shop.Item {Name: "spoon", Cents: 300}',
        "discount int = 10",
        "sum int = 450",
        'item example.com/till/shop.Item = shop.Item {Name: "cup", Cents: 1200}',
        "i int = 1",
        "line int = 1080",
      ],
      watch: ["len(items) * 2 int = 6"],
      status: "stopped at price.go:18",
      toolbar: [
        "Continue (F5)",
        "Step Over (F10)",
        "Step Into (F11 or ⌘;)",
        "Step Out (⇧F11 or ⇧⌘;)",
        "Restart",
        "Stop (⇧F5)",
      ],
    },
    set: {
      session: "gjbyvz",
      stop: 1,
      thread: 5,
      frame: 0,
      name: "discount",
      value: "50",
    },
    caller: {
      asked: {
        session: "gjbyvz",
        stop: 1,
        thread: 5,
        frame: 1,
        ref: 1008,
      },
      lane: [
        "8 Clear breakpoint on line 8",
        "10 Set breakpoint on line 10. The chosen frame is here",
      ],
      tab: "shop/price_test.go",
    },
    sent: [
      {
        chat: "chat_docked",
        id: expect.stringMatching(/^entry_/u),
        text: 'Under the debugger, TestTotal is stopped in /nyte-debug-test:\n\nbreakpoint at shop/price.go:18 in shop.Total\n  sum += line\n\nStack:\n  shop.Total shop/price.go:18\n  shop.TestTotal shop/price_test.go:10\n  testing.tRunner /opt/go/1.27.5/src/testing/testing.go:2195\n  testing.(*T).Run.gowrap1 /opt/go/1.27.5/src/testing/testing.go:2260\n  runtime.goexit /opt/go/1.27.5/src/runtime/asm_arm64.s:1039\n\nVariables:\n  items []example.com/till/shop.Item = []shop.Item len: 3, cap: 3, [{Name: "tea", Cents: 450},{Name: "cup", Cents: 1200},{Name: "spoon", Cents: 300}]\n    [0] example.com/till/shop.Item = shop.Item {Name: "tea", Cents: 450}\n    [1] example.com/till/shop.Item = shop.Item {Name: "cup", Cents: 1200}\n      Name string = "cup"\n      Cents int = 1200\n    [2] example.com/till/shop.Item = shop.Item {Name: "spoon", Cents: 300}\n  discount int = 50\n  sum int = 450\n  item example.com/till/shop.Item = shop.Item {Name: "cup", Cents: 1200}\n  i int = 1\n  line int = 1080\n\nWatched:\n  len(items) * 2 int = 6',
      },
    ],
    stepped: {
      asked: [
        {
          session: "gjbyvz",
          wait: 0,
          stop: 1,
        },
      ],
      summary: "TestTotalStopped at price.go:13 in shop.Total, step",
    },
    refused: {
      notes: [
        "The program is not at its stop 1 any more: it is stopped now at shop/price.go:13 in shop.Total on step. Nothing was done.",
        "Not bound: price.go:5 (could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement).",
      ],
      out: [
        {
          session: "gjbyvz",
          wait: 0,
          stop: 2,
        },
      ],
    },
    edited: {
      notes: [
        "The program is not at its stop 1 any more: it is stopped now at shop/price.go:13 in shop.Total on step. Nothing was done.",
        "shop/price.go has changed since the program started. It runs the text from before.",
        "Not bound: price.go:6 (could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement), price.go:12 (the file has changed since the program started, so it is not in the program).",
      ],
      lane: [
        "6 Clear breakpoint on line 6, not bound: could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement",
        "12 Clear breakpoint on line 12, not bound: the file has changed since the program started, so it is not in the program",
        "14 Set breakpoint on line 14. The program is stopped here",
        "19 Clear breakpoint on line 19, when i == 1, bound",
        "21 Clear logpoint on line 21, logs sum={sum}, bound",
        "27 Clear breakpoint on line 27, disabled",
      ],
      lines: ["14"],
    },
    away: {
      notes: [
        "The Nyte server is away. This is how the program was.",
        "The program is not at its stop 1 any more: it is stopped now at shop/price.go:13 in shop.Total on step. Nothing was done.",
        "shop/price.go has changed since the program started. It runs the text from before.",
        "Not bound: price.go:6 (could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement), price.go:12 (the file has changed since the program started, so it is not in the program).",
      ],
      on: [],
    },
    ended: {
      summary: "TestTotalEnded with exit code 1",
      notes: [
        "Not bound: price.go:5 (could not find statement at /nyte-debug-test/shop/price.go:5, please use a line with a statement).",
      ],
      output:
        'item.Name"cup"goneUnable to evaluate expression: could not find symbol value for goneprice.go:20sum=1680total 1680\n--- FAIL: TestTotal (0.28s)\n    price_test.go:11: Total = 1680, want 1800\nFAIL\n',
      lines: [],
      status: "",
    },
    crash: {
      summary: "TestTotalStopped at price.go:26 in shop.Must, exception",
      notes: ['panic: "negative total -5"'],
      output: "--- FAIL: TestMust (0.00s)\n",
      stack: ["shop.Mustprice.go:26", "shop.TestMustprice_test.go:16", "3 library frames"],
      saved: [
        {
          folder: "/nyte-debug-test",
          path: "shop/price.go",
          format: true,
        },
      ],
    },
    chosen: {
      labels: ["Unrecovered Panics", "Fatal Throws"],
      exceptions: [{ session: "9csxda" }, { session: "9csxda", stops: ["unrecovered-panic"] }],
      run: ["Set BreakpointF9", "Set Conditional Breakpoint…⇧F9", "Run to Line 29"],
      to: {
        session: "9csxda",
        wait: 0,
        stop: 1,
        to: { path: "shop/price.go", line: 29 },
      },
      summary: "TestTotalStopped at price.go:26 in shop.Must, exception",
    },
    stoppedByOwner: "TestTotalEnded by you",
    together: {
      stops: ["unrecovered-panic"],
      summary: "TestTotalStopped at price.go:12 in shop.Total, breakpoint",
      notes: [],
      output: "Nothing printed yet.",
      threads: [
        "* [Go 37] shop.Total (Thread 16552726), stopped on breakpoint",
        "[Go 1] testing.(*T).Run",
        "[Go 2] runtime.gopark",
      ],
    },
    thread: {
      asked: {
        session: "yc6cz6",
        stop: 1,
        thread: 34,
        frame: 5,
      },
      stack: ["shop.TestTogetherprice_test.go:26", "3 library frames"],
    },
    lost: {
      summary: "TestTotalLost",
      notes: ["The Nyte server it ran under has stopped, and the program with it."],
      output: "It printed nothing.",
    },
    never: {
      summary: "TestTotalEnded with exit code 0, never stopped",
      notes: [],
      output: "total 1800\nPASS\n",
    },
    broken: {
      summary: "TestTotalDidn’t start",
      notes: [
        "dlv refused launch: Failed to launch: Build error: Check the debug console for details.",
      ],
      output:
        "Building tests of .\nBuild Error: go test -c -o /var/folders/70/ll0pwzzn4m74dxzp5kp26mx80000gn/T/nyte-debug-1121fc9d/nyte-debug-1668910033/debuggee -gcflags all=-N -l .\n# example.com/till/shop [example.com/till/shop.test]\n./price.go:28:9: undefined: m (exit status 1)\n",
    },
    offer: {
      summary: "cart.tsNot installed",
      text: [
        "Debugging cart.ts takes js-debug, which is not installed. This downloads js-debug 1.151.0, 1.3 MB, from github.com/microsoft/vscode-js-debug into the Nyte home.Download js-debug (1.3 MB)",
      ],
    },
    failed: [
      'Couldn’t install js-debug: js-debug 1.151.0 was not installed: it could not be fetched: Get "https://github.com/microsoft/vscode-js-debug/releases/download/v1.151.0/js-debug-dap-v1.151.0.tar.gz": proxyconnect tcp: dial tcp 127.0.0.1:9: connect: connection refused; nothing was left behind',
    ],
    moved: {
      asked: {
        folder: "/nyte-debug-test",
        kind: "program",
        path: "web/cart.ts",
        breakpoints: [
          {
            path: "web/price.ts",
            line: 8,
          },
        ],
        anyway: true,
        wait: 0,
        idle: 120,
      },
      installs: 2,
      tab: "web/price.ts",
      takesTyping: false,
      summary: "cart.tsStopped at price.ts:9 in total, breakpoint",
      notes: [],
      output: "Nothing printed yet.",
      lane: [
        "8 Clear breakpoint on line 8, no code here, stops at line 9",
        "9 Set breakpoint on line 9. The program is stopped here",
      ],
      stack: ["totalprice.ts:9", "<anonymous>cart.ts:8", "6 library frames", "1 more frame"],
    },
    listed: {
      status: "stopped at price.ts:9, +1 program stopped",
      programs: ["shop, from “Fix the total”. Stopped at price.go:21 in shop.Total, breakpoint"],
    },
    chats: {
      summary: "shop, from “Fix the total”Stopped at price.go:21 in shop.Total, breakpoint",
      notes: [
        "A chat’s program, with the chat’s breakpoints. If you move or end it, the chat is told before its next command does anything.",
      ],
      output: "total 1800\n",
      others: ["cart.ts. Stopped at price.ts:9 in total, breakpoint"],
      actions: ["Send to Agent", "Leave Program"],
      lines: ["21"],
    },
    handed: {
      summary: "shopStopped at price.go:21 in shop.Total, breakpoint",
      notes: ["Its chat’s run has ended. The program is yours now."],
    },
    closing: [
      {
        session: "nkav7q",
      },
    ],
  });
});
