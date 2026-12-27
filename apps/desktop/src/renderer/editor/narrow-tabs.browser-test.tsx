import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { EditorTabs } from "./editor-tabs.tsx";
import { fileActions, useFileTabs } from "./file-store.ts";

const VIEW = "/tmp/nyte-narrow-tabs-test";

function Strip() {
  const { tabs, active } = useFileTabs(VIEW);

  return (
    <EditorTabs
      viewKey={VIEW}
      tabs={tabs}
      active={active}
      onClose={() => undefined}
      onOpenInBrowser={() => undefined}
      onCopyPath={() => undefined}
    />
  );
}

export async function run(): Promise<string> {
  const host = document.createElement("div");
  host.style.width = "100px";
  document.body.append(host);
  fileActions.open(VIEW, { path: `${VIEW}/architecture-overview.md` });
  createRoot(host).render(<Strip />);
  await new Promise((resolve) => {
    setTimeout(resolve, 200);
  });

  const right = (selector: string) => host.querySelector(selector)?.getBoundingClientRect().right;

  return JSON.stringify({ tab: right("[data-file-active]"), track: right("[data-file-track]") });
}
