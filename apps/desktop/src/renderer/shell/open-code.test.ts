// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import { fileActions } from "../editor/file-store.ts";
import { openCode } from "./open-code.tsx";

afterEach(() => {
  delete window.nyteCode;
});

test("the switch to Nyte Code brings the chat, and the file the workbench shows at its line", async () => {
  const open = vi.fn();

  Object.assign(window, { nyteCode: { open } });
  await openCode("/work/switch", "chat_1");
  fileActions.open("/work/switch", {
    path: "/work/switch/src/app.ts",
    target: { kind: "position", line: 42 },
  });
  await openCode("/work/switch", "chat_1");

  expect(open.mock.calls).toEqual([
    ["/work/switch", { chat: "chat_1" }],
    ["/work/switch", { chat: "chat_1", file: { path: "/work/switch/src/app.ts", line: 42 } }],
  ]);
});
