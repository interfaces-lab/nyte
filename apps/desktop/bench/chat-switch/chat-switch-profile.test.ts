import { describe, test } from "vitest";
import { testRenderer } from "../../test/renderer.ts";

const MEASURE_MS = 900_000;

async function print(entry: string, label: string): Promise<void> {
  const output = await testRenderer(new URL(entry, import.meta.url), "no-preference");

  console.log(`chat-switch-profile ${label}\n${JSON.stringify(output, null, 2)}`);
}

describe.skipIf(process.env.CHAT_SWITCH_PROFILE === undefined)(
  "what a cold open at 0 ms spends its time on (set CHAT_SWITCH_PROFILE=1 to measure)",
  () => {
    test(
      "by transcript size, and with plain answers or no tool calls",
      { timeout: MEASURE_MS },
      async () => {
        await print("./chat-switch-profile.browser-test.tsx", "sizes");
      },
    );

    test(
      "the commits from the switch until the transcript settles, in a profiling build",
      { timeout: MEASURE_MS },
      async () => {
        await print("./chat-switch-commits.browser-test.tsx", "commits");
      },
    );
  },
);
