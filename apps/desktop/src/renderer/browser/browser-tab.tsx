import { previewFile, PREVIEW_SCHEME } from "../../shared/file-preview.ts";
import { deferredComponent } from "../lib/deferred-component.ts";
import { defineTabView } from "../workbench/tab-views.ts";
import { workbench } from "../workbench/store.ts";
import { displayAddress } from "./browser-address.ts";
import { browserBridge } from "./browser-bridge.ts";
import { bringGuestHere } from "./browser-guests.tsx";
import { browserSurface } from "./browser-kind.ts";
import {
  closeBrowserTabs,
  readBrowserSurface,
  subscribeBrowserSurfaces,
} from "./browser-surfaces.ts";

const BrowserPanel = deferredComponent(
  async () => (await import("./browser-panel.tsx")).BrowserPanel,
);

defineTabView({
  kind: "browser",
  subscribe: subscribeBrowserSurfaces,
  name(tab) {
    const file = previewFile(tab.url)?.path.split("/").at(-1);
    const host = URL.parse(tab.url)?.host.replace(/^www\./u, "");
    const title = readBrowserSurface(browserSurface(tab)).state?.title;

    if (!host) return undefined;

    return !title || title.startsWith(file ? PREVIEW_SCHEME : host) ? (file ?? host) : title;
  },
  facts: (tab, label) => ({ title: `${label}\n${displayAddress(tab.url)}` }),
  press: (tab) => bringGuestHere(browserSurface(tab)),
  launch: {
    repeats: true,
    offered: () => browserBridge() !== undefined,
    open: (view) =>
      workbench.dispatch(view, {
        kind: "add",
        tab: { id: crypto.randomUUID(), kind: "browser", url: "about:blank", surface: null },
        activate: true,
      }),
  },
  Panel: ({ tab, viewKey, visible }) => (
    <BrowserPanel
      surface={browserSurface(tab)}
      visible={visible}
      url={tab.url}
      owner={viewKey}
      onCloseAll={() => closeBrowserTabs(workbench, viewKey)}
      onUrlChange={(url) =>
        workbench.dispatch(viewKey, {
          kind: "patch",
          id: tab.id,
          change: (open) => (open.kind === "browser" ? { ...open, url } : open),
        })
      }
    />
  ),
});
