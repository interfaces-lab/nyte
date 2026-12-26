import process from "node:process";

/**
 * Ends a Vitest run that is stuck. Vitest's own timeouts are timers in the worker, so a test that
 * loops without yielding never reaches them. This one is in the main process, and Vitest's watchdog
 * kills the workers once that exits. A debugger turns timeouts off with `--test-timeout=0`.
 */
export function setup({ vitest: { config } }) {
  if (config.watch || config.testTimeout === 0) return;

  setTimeout(() => {
    process.stderr.write(
      "\nThe test run was ended after 5 minutes: it is stuck, or it covers too much. Run only the test files your change covers, and find what hangs before running it again.\n",
    );
    process.exit(1);
  }, 300_000).unref();
}
