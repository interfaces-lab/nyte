import process from "node:process";

/** Ends a Vitest run that is stuck. */
export function setup({ vitest: { config } }) {
  if (config.watch || config.testTimeout === 0) return;

  setTimeout(() => {
    process.stderr.write(
      "\nThe test run was ended after 5 minutes: it is stuck, or it covers too much. Run only the test files your change covers, and find what hangs before running it again.\n",
    );
    process.exit(1);
  }, 300_000).unref();
}
