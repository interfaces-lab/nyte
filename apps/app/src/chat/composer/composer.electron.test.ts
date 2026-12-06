import { expect, test } from "vitest";
import { NO_MOUSE, testRenderer } from "../../../test/renderer.ts";

test.for([
  {
    name: "a new chat's send held for the host starts once, where its draft is",
    entry: "blank-conversation",
  },
  {
    name: "the editor reports references and keeps the native selection",
    entry: "composer-editor",
  },
  {
    name: "composer padding belongs to the editable and takes real clicks",
    entry: "composer-selection",
    mouse: true,
  },
  {
    name: "the composer's stop, queue edit, keys, send and refusal flows",
    entry: "composer-states",
  },
])("$name", { timeout: 90_000 }, async ({ entry, mouse = false }, { skip }) => {
  const result = await testRenderer(
    new URL(`./${entry}.browser-test.tsx`, import.meta.url),
    `window.nyte = { clientSurface: "desktop", platform: "linux", host: { setThemePreference() {} } };`,
    { mouse },
  );

  skip(result === NO_MOUSE, NO_MOUSE);
  expect(result).toBe("passed");
});
