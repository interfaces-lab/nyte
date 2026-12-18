import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "a reload takes up the window's terminals on the same shells, and only a close stops them",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./terminal-reload.browser-test.tsx", import.meta.url),
    );

    expect(output.startsWith("{"), output).toBe(true);
    const result: unknown = JSON.parse(output);

    expect(result).toMatchObject({
      sameShells: true,
      stoppedOnReload: [],
      stoppedEvery: true,
      tabs: ["Terminal 1", "Terminal 2"],
    });
  },
);
