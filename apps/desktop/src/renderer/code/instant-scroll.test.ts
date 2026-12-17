import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test(
  "opening a file via Cmd+P or switching tabs lets pointer and keyboard scroll immediately",
  { timeout: 180_000 },
  async () => {
    const output = await testRenderer(
      new URL("./instant-scroll.browser-test.tsx", import.meta.url),
      "no-preference",
    );

    expect(output.startsWith("{"), output).toBe(true);

    expect(JSON.parse(output)).toEqual({
      backdropPointerEvents: expect.stringMatching(/^(none|unmounted)$/u),
      hitTagDuringFade: "diffs-container",
      activeRoleAfterCmdP: "textbox",
      scrolledAfterCmdP: true,
      activeRoleAfterTabSwitch: "textbox",
      scrolledAfterTabSwitch: true,
    });
  },
);
