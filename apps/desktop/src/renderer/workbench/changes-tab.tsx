import { deferredComponent } from "../lib/deferred-component.ts";
import { openExternal } from "../lib/open-external.ts";
import { openUncommittedChanges } from "./commands.ts";
import { workbench } from "./store.ts";
import { defineTabView } from "./tab-views.ts";
import type { ChangesTabPatch } from "./view-reducer.ts";

const ChangesPanel = deferredComponent(
  async () => (await import("./changes-panel.tsx")).ChangesPanel,
);

defineTabView({
  kind: "changes",
  launch: { repeats: false, open: openUncommittedChanges },
  Panel({ tab, viewKey, visible, sidebarVisible, chat, runs, onToggleSidebar }) {
    const change = (patch: ChangesTabPatch): void =>
      workbench.dispatch(viewKey, {
        kind: "patch",
        id: tab.id,
        change: (open) => (open.kind === "changes" ? { ...open, ...patch } : open),
      });

    return (
      <ChangesPanel
        visible={visible}
        scope={tab.scope}
        selectedPath={tab.selectedPath ?? undefined}
        revealPathRevision={tab.pathRevealRevision}
        scrollTop={tab.scrollTop}
        fileTreeVisible={sidebarVisible}
        chat={chat}
        runs={runs}
        onScopeChange={(scope) => change({ scope, selectedPath: null, scrollTop: 0 })}
        onToggleFileTree={onToggleSidebar}
        onScrollTop={(scrollTop, selectedPath) =>
          change({ scrollTop: Math.max(0, scrollTop), selectedPath: selectedPath ?? null })
        }
        onOpenLink={openExternal}
      />
    );
  },
});
