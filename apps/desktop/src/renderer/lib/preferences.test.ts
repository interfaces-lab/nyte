// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { Type } from "typebox";
import { afterEach, expect, test } from "vitest";
import type { HostsBridge, Preferences } from "../../shared/hosts-contract.ts";
import { persisted } from "./persisted.ts";
import { followPreferences } from "./preferences.ts";

const EDITOR = "nyte.desktop.editor.v1";
const DRAFTS = "nyte.desktop.drafts.v1";

function fakeBridge(current: HostsBridge["current"], preferences: Preferences | null) {
  const shared: [string, string][] = [];
  let listener: (key: string, value: string) => void = () => undefined;

  return {
    shared,
    tell: (key: string, value: string) => listener(key, value),
    bridge: {
      current,
      preferences,
      sharePreference: (key: string, value: string) => void shared.push([key, value]),
      onPreference: (next: typeof listener) => {
        listener = next;

        return () => undefined;
      },
    },
  };
}

afterEach(() => localStorage.clear());

test("a window on this machine shares the user's preferences and nothing of the server's", () => {
  localStorage.setItem(EDITOR, `{"wordWrap":false}`);
  localStorage.setItem(DRAFTS, `["tab:1"]`);
  const { bridge, shared } = fakeBridge(null, null);

  followPreferences(bridge);

  expect(shared).toEqual([[EDITOR, `{"wordWrap":false}`]]);
});

test("a window on another host opens with them, and follows a change made elsewhere", () => {
  const { bridge, shared, tell } = fakeBridge(
    { id: "a", name: "Air" },
    { [EDITOR]: `{"wordWrap":false}`, [DRAFTS]: `["tab:theirs"]` },
  );
  const editor = persisted(EDITOR, Type.Record(Type.String(), Type.Unknown()), {});

  followPreferences(bridge);
  expect(editor.get()).toEqual({ wordWrap: false });
  expect(localStorage.getItem(DRAFTS)).toBeNull();
  expect(shared).toEqual([]);

  tell(EDITOR, `{"wordWrap":true}`);
  expect(editor.get()).toEqual({ wordWrap: true });
});
