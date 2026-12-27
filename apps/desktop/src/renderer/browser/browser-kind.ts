import { Type } from "typebox";
import { Value } from "typebox/value";
import { previewUrl } from "../../shared/file-preview.ts";
import { shownHost } from "../lib/hosts-bridge.ts";
import { defineTabKind } from "../workbench/kinds.ts";
import type { OfKind } from "../workbench/kinds.ts";
import type { WorkbenchViewKey } from "../workbench/model.ts";
import { fileAddress } from "../workbench/paths.ts";
import { workbench } from "../workbench/store.ts";
import { browserBridge } from "./browser-bridge.ts";

declare module "../workbench/model.ts" {
  interface TabFields {
    readonly browser: { readonly url: string; readonly surface: string | null };
  }
}

const BrowserState = Type.Object({
  url: Type.String({ minLength: 1 }),
  surface: Type.Optional(Type.String()),
});

export const BROWSER = defineTabKind({
  kind: "browser",
  label: "Browser",
  icon: "globe",
  read: ({ id, state }) =>
    Value.Check(BrowserState, state)
      ? { id, kind: "browser", url: state.url, surface: state.surface || null }
      : undefined,
  write: ({ url, surface }) => ({ state: surface === null ? { url } : { url, surface } }),
  same: (open, wanted) =>
    wanted.surface === null
      ? open.surface === null && open.url === wanted.url
      : open.surface === wanted.surface,
});

export function browserSurface(tab: OfKind<"browser">): string {
  return tab.surface ?? tab.id;
}

export function openUrl(view: WorkbenchViewKey, url: string, activate = true): void {
  workbench.dispatch(view, {
    kind: "open",
    tab: { id: crypto.randomUUID(), kind: "browser", url, surface: null },
    activate,
  });
}

export function opensInBrowser(path: string): boolean {
  return browserBridge() !== undefined && shownHost() === null && /\.html?$/iu.test(path);
}

export function openPreview(view: WorkbenchViewKey, path: string): void {
  openUrl(view, previewUrl(fileAddress(path, view)));
  const { tabs, active } = workbench.getView(view);
  const tab = tabs.find(({ id }) => id === active);

  if (tab?.kind === "browser") {
    void browserBridge()?.navigate({ surface: browserSurface(tab), action: "reload" });
  }
}
