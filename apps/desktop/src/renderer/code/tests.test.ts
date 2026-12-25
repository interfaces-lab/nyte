import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

const FOLDER = "/nyte-tests-test";

test("a test file has a control at each test, a run shows how each went at its line and in the panel, and says what is out of date, partial, stopped, not built and unavailable, against the engine's recorded answers", async () => {
  const output = await testRenderer(new URL("./tests.browser-test.tsx", import.meta.url));

  expect(output).toEqual({
    older: {
      controls: [],
      tests: [],
      file: [],
      asked: [],
    },
    listed: {
      controls: ["8 Run TestTotal", "14 Run TestTotalIsNeverNegative", "24 Run TestLater"],
      menu: ["Run Test", "Run Test with Coverage"],
      drawn: [true],
      asked: [
        {
          folder: FOLDER,
          path: "shop/price_test.go",
        },
      ],
    },
    running: {
      controls: [
        "8 Stop TestTotal, running",
        "14 Run TestTotalIsNeverNegative",
        "24 Run TestLater",
      ],
      status: ["running"],
    },
    failed: {
      asked: {
        folder: FOLDER,
        paths: ["shop/price_test.go"],
        list: ["failed", "passed", "skipped"],
        run: "^TestTotal$",
      },
      controls: ["8 Run TestTotal, failed", "14 Run TestTotalIsNeverNegative", "24 Run TestLater"],
      notes: ["10 TestTotal: Total(100, 10) = 110\n    want 90"],
      summary: "TestTotal: 1 failed",
      rows: ["TestTotal: Total(100, 10) = 110, shop/price_test.go:10"],
      panel: [],
    },
    during: {
      controls: [
        "8 Run TestTotal, failed",
        "14 Stop TestTotalIsNeverNegative, running",
        "24 Stop TestLater, waiting",
      ],
      notes: [],
      summary: "Running price_test.go… 1 done",
    },
    file: {
      asked: {
        folder: FOLDER,
        paths: ["shop/price_test.go"],
        list: ["failed", "passed", "skipped"],
        run: "^(?:TestTotal|TestTotalIsNeverNegative|TestLater)$",
      },
      controls: [
        "8 Run TestTotal, failed",
        "14 Run TestTotalIsNeverNegative, passed",
        "24 Run TestLater, skipped",
      ],
      notes: ["10 TestTotal: Total(100, 10) = 110\n    want 90"],
      summary: "price_test.go: 1 failed, 2 passed, 1 skipped",
    },
    sent: {
      message: [
        {
          chat: "chat_tests",
          id: expect.stringMatching(/^entry_/u),
          text: "TestTotal failed in /nyte-tests-test:\n\nshop/price_test.go:10\nTotal(100, 10) = 110\n    want 90\n\nRan in shop: go test -json -run '^(?:TestTotal|TestTotalIsNeverNegative|TestLater)$' ./.",
        },
      ],
      said: ["Sent to agent"],
    },
    edited: {
      controls: [
        "9 Run TestTotal, failed, out of date",
        "15 Run TestTotalIsNeverNegative, passed, out of date",
        "25 Run TestLater, skipped, out of date",
      ],
      notes: ["11 TestTotal, out of date: Total(100, 10) = 110\n    want 90"],
      rows: ["TestTotal: Total(100, 10) = 110, shop/price_test.go:10, out of date"],
    },
    stopped: {
      saved: [
        {
          folder: FOLDER,
          path: "shop/price_test.go",
        },
      ],
      controls: [
        "8 Run TestTotal, failed",
        "14 Run TestTotalIsNeverNegative, passed",
        "24 Run TestLater, skipped",
      ],
      summary: "price_test.go: Stopped",
      notes: ["Stopped before the run ended."],
    },
    covered: {
      asked: {
        folder: FOLDER,
        paths: ["shop/price_test.go"],
        list: ["failed", "passed", "skipped"],
        run: "^(?:TestTotal|TestTotalIsNeverNegative|TestLater)$",
        missed: true,
      },
      rows: [
        "TestTotal: Total(100, 10) = 110, shop/price_test.go:10",
        "shop/price.go: 80%, 4 of 5 statements",
      ],
      missed: ["9"],
      list: 1,
    },
    cleared: {
      rows: [],
    },
    partial: {
      controls: [
        "8 Run TestTotal, failed",
        "14 Run TestTotalIsNeverNegative, not run: Partial. Not checked: shop/price_test.go (no test that ^TestGone$ matches ran).",
        "24 Run TestLater, skipped",
      ],
      summary: "TestTotalIsNeverNegative: No tests ran, partial",
      notes: ["Partial. Not checked: shop/price_test.go (no test that ^TestGone$ matches ran)."],
    },
    build: {
      controls: [
        "8 Run TestTotal, not run: The tests did not build.",
        "14 Run TestTotalIsNeverNegative, not run: The tests did not build.",
        "24 Run TestLater, not run: The tests did not build.",
      ],
      notes: ["10 Build failed: undefined: gone"],
      summary: "price_test.go: Build failed",
      rows: ["Build failed: undefined: gone, shop/price_test.go:10"],
    },
    unavailable: {
      controls: [
        "3 Run adds, not run: web: vitest measures coverage with node_modules/@vitest/coverage-v8 or node_modules/@vitest/coverage-istanbul, which is not there; without cover its tests run",
      ],
      summary: "add.test.ts: Unavailable",
      notes: [
        "Unavailable: web: vitest measures coverage with node_modules/@vitest/coverage-v8 or node_modules/@vitest/coverage-istanbul, which is not there; without cover its tests run",
      ],
    },
  });
});
