import { writeSync } from "node:fs";
import process from "node:process";
import { isMainThread, Worker } from "node:worker_threads";

// WARNING: Bun's own timeout never fires in a test that loops without yielding, so this one needs its own thread.
if (isMainThread) new Worker(new URL(import.meta.url)).unref();
else {
  setTimeout(() => {
    writeSync(
      2,
      "\nThe test run was ended after 5 minutes: it is stuck, or it covers too much. Run only the test files your change covers, and find what hangs before running it again.\n",
    );
    process.kill(process.pid, "SIGKILL");
  }, 300_000);
}
