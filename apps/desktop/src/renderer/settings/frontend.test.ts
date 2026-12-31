import { expect, test } from "vitest";
import { testRenderer } from "../../../test/renderer.ts";

test("Frontend keeps an invalid address editable and switches between all three sources", async () => {
  const result = await testRenderer(new URL("./frontend.browser-test.tsx", import.meta.url));

  expect(result).toEqual({
    initial: true,
    invalid: "true",
    linked: "Check the server address.",
    overflow: false,
    changes: [
      { kind: "build", folder: "/Users/ada/Projects/nyte-ui/dist" },
      { kind: "server", url: "bad" },
      { kind: "server", url: "http://localhost:5173" },
      { kind: "default" },
    ],
  });
});
