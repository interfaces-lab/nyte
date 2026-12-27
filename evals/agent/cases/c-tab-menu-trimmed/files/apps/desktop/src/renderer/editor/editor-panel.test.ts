import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { editorPanel } from "./editor-panel.ts";
import { fakeSession, fakeShell } from "./fake-editor.ts";

const page = { path: "/site/index.html", name: "index.html", preview: false, unsaved: true };

describe("editorPanel", () => {
  it("saves an HTML file before its toolbar button opens it in the browser", async () => {
    const calls: string[] = [];

    editorPanel(fakeSession([page], calls), fakeShell(calls)).toolbar[0]?.press();
    await Promise.resolve();

    assert.deepEqual(calls, ["save /site/index.html", "openBrowserTab /site/index.html"]);
  });

  it("closes a tab", () => {
    const calls: string[] = [];

    editorPanel(fakeSession([page], calls), fakeShell(calls)).tabs[0]?.onClose();

    assert.deepEqual(calls, ["close /site/index.html"]);
  });
});
