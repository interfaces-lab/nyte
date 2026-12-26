import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { createWorkbenchStore } from "../workbench/store.ts";
import { createFileTabStore } from "./file-store.ts";

const first = { path: "/workspace/src/a.ts" };

const second = { path: "/workspace/src/b.ts" };

const third = { path: "/workspace/src/c.ts" };

const key = "/workspace";

describe("file runtime store", () => {
  test("documents use workbench tab IDs while order and activation stay in the workbench store", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);

    const changes = "changes";
    workbench.dispatch(key, {
      kind: "open-changes",
      id: changes,
      scope: { kind: "uncommitted" },
      path: null,
    });

    store.actions.open(key, first);
    store.actions.open(key, second);
    store.actions.open(key, { ...first, target: { kind: "position", line: 12 } });

    const tabs = store.getView(key).tabs;
    assert.equal(tabs.length, 2);
    assert.deepEqual(tabs[0]?.target, { kind: "position", line: 12 });
    assert.equal(store.getView(key).active?.path, first.path);
    assert.deepEqual(
      workbench.getView(key).tabs.map((tab) => tab.kind),
      ["changes", "file", "file"],
    );
    assert.equal(workbench.getView(key).tabs[0]?.id, changes);
    assert.equal(workbench.getView(key).active, tabs[0]?.id);
  });

  test("unsaved changes stay with their tab across switches and apart between workspaces", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);
    const other = "/other-workspace";
    store.actions.open(key, first);
    store.actions.setDirty(key, first.path, true);
    store.actions.open(key, second);
    store.actions.open(other, first);
    store.actions.setDirty(other, first.path, false);

    assert.equal(store.getView(key).tabs[0]?.dirty, true);
    assert.equal(store.getView(other).tabs[0]?.dirty, false);
    assert.notEqual(store.getView(key).tabs[0]?.id, store.getView(other).tabs[0]?.id);
  });

  test("a switch brings the file the open workbench shows, at its caret line, and nothing else", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);

    store.actions.open(key, { ...first, target: { kind: "position", line: 12 } });
    assert.deepEqual(store.actions.shownPlace(key), { path: first.path, line: 12 });

    const id = workbench.getView(key).active ?? "";
    store.actions.track(id, () => ({ kind: "lines", lines: { start: 30, end: 31 } }));
    assert.deepEqual(store.actions.shownPlace(key), { path: first.path, line: 30 });

    workbench.dispatch(key, { kind: "toggle" });
    assert.equal(store.actions.shownPlace(key), undefined);

    workbench.dispatch(key, { kind: "toggle" });
    workbench.dispatch(key, {
      kind: "open-changes",
      id: "changes",
      scope: { kind: "uncommitted" },
      path: null,
    });
    assert.equal(store.actions.shownPlace(key), undefined);
  });

  test("unsaved closes wait in request order and cancel keeps the remaining tabs unsaved", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);

    for (const location of [first, second, third]) {
      store.actions.open(key, location);
      store.actions.setDirty(key, location.path, true);
    }

    const tabs = store.getView(key).tabs;
    const a = tabs[0];
    const b = tabs[1];
    const c = tabs[2];
    assert.ok(a !== undefined && b !== undefined && c !== undefined);

    for (const tab of tabs) assert.equal(store.actions.close(key, tab.id), false);
    store.actions.close(key, b.id);
    assert.equal(store.getView(key).pendingClose?.id, a.id);
    store.actions.setDirty(key, first.path, false);
    assert.equal(store.getView(key).pendingClose?.id, b.id);
    assert.deepEqual(
      store.getView(key).tabs.map((tab) => tab.id),
      [b.id, c.id],
    );
    store.actions.cancelClose(key);
    assert.equal(store.getView(key).pendingClose, undefined);
    assert.deepEqual(
      store.getView(key).tabs.map((tab) => tab.dirty),
      [true, true],
    );
  });

  test("a file renamed while it is saved is done saving once the save ends", () => {
    const store = createFileTabStore(createWorkbenchStore());
    store.actions.open(key, first);
    const id = store.getView(key).tabs[0]?.id ?? "";

    store.actions.setDirty(key, first.path, true);
    store.actions.setSaving(key, id, true);
    store.actions.moved(key, [{ from: first.path, to: "/workspace/src/new.ts" }]);
    store.actions.setDirty(key, "/workspace/src/new.ts", false);
    store.actions.setSaving(key, id, false);
    store.actions.setDirty(key, first.path, true);
    assert.equal(store.getView(key).tabs[0]?.saving, false);
    assert.equal(store.unsaved(), false);
    assert.equal(store.actions.close(key, id), true);
  });

  test("a reveal is over once the sidebar opened and the tree showed the folder", () => {
    const store = createFileTabStore(createWorkbenchStore());

    store.actions.reveal(key, "src/");
    assert.equal(store.getView(key).revealOpensSidebar, true);
    store.actions.sidebarOpened(key);
    assert.equal(store.getView(key).revealOpensSidebar, false);
    assert.equal(store.getView(key).revealPath, "src/");
    store.actions.revealed(key);
    assert.equal(store.getView(key).revealPath, undefined);
  });

  test("clean previews replace each other while pinned files remain", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);
    store.actions.open(key, { ...first, preview: true });
    store.actions.open(key, { ...second, preview: true });
    store.actions.pin(key, store.getView(key).tabs[0]?.id ?? "");
    store.actions.open(key, { ...third, preview: true });

    assert.deepEqual(
      store.getView(key).tabs.map((tab) => [tab.path, tab.preview]),
      [
        [second.path, false],
        [third.path, true],
      ],
    );
  });

  test("queued files that finish saving close without a second discard confirmation", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);

    for (const location of [first, second]) {
      store.actions.open(key, location);
      store.actions.setDirty(key, location.path, true);
    }

    for (const tab of store.getView(key).tabs) store.actions.close(key, tab.id);
    const saving = store.getView(key).tabs.find((tab) => tab.path === second.path)?.id ?? "";

    store.actions.setSaving(key, saving, true);
    store.actions.setDirty(key, second.path, false);
    store.actions.setDirty(key, first.path, false);
    assert.equal(store.getView(key).pendingClose?.path, second.path);
    store.actions.setSaving(key, saving, false);
    assert.equal(store.getView(key).pendingClose, undefined);
    assert.equal(store.getView(key).tabs.length, 0);
  });

  test("history restores file locations without owning tab activation", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);
    store.actions.open(key, { ...first, target: { kind: "position", line: 10 } });
    store.actions.open(key, { ...first, target: { kind: "position", line: 20 } });
    store.actions.open(key, second);
    store.actions.back(key);
    assert.equal(store.getView(key).active?.path, first.path);
    assert.deepEqual(store.getView(key).tabs[0]?.target, { kind: "position", line: 20 });
    store.actions.back(key);
    assert.deepEqual(store.getView(key).tabs[0]?.target, { kind: "position", line: 10 });
  });

  test("opening a file at a line publishes once, with the tab and its line together", () => {
    const workbench = createWorkbenchStore();
    const store = createFileTabStore(workbench);
    store.actions.open(key, first);
    const seen: [string | undefined, number | undefined][] = [];

    const unsubscribe = store.subscribe(() => {
      const active = store.getView(key).active;
      seen.push([
        active?.path,
        active?.target?.kind === "position" ? active.target.line : undefined,
      ]);
    });

    store.actions.open(key, {
      ...second,
      target: { kind: "position", line: 5 },
      preview: true,
    });
    store.actions.back(key);
    unsubscribe();

    assert.deepEqual(seen, [
      [second.path, 5],
      [first.path, undefined],
    ]);
  });
});
