import type { Connection } from "@nyte-ai/sdk/connect";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../shell/workbench-tabs.ts";
import "../theme/tokens.stylex.ts";
import { workbench } from "./store.ts";
import { WorkbenchStage } from "./workbench-stage.tsx";

const FOLDER = "/tmp/nyte-workbench-panel-test";

const stub = { call: () => Promise.resolve({}), watch: () => undefined, close: () => undefined };

// oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The side chat panel this fixture opens makes no calls.
const connection = stub as unknown as Connection;

/** Switches tabs and covers the chat while keeping their original hosts mounted. */
export function run(): string {
  const host = document.body.appendChild(document.createElement("div"));
  const page = document.body.appendChild(document.createElement("div"));

  page.style.backgroundColor = role.bgBase;
  host.style.width = "1600px";
  for (const id of ["one", "two"]) {
    workbench.dispatch(FOLDER, { kind: "add", tab: { id, kind: "side" }, activate: true });
  }
  flushSync(() =>
    createRoot(host).render(
      <WorkbenchStage connection={connection} folder={FOLDER} runs={undefined} mac card>
        <p>chat</p>
      </WorkbenchStage>,
    ),
  );
  const panel = host.querySelector("[data-nyte-workbench]");

  if (panel === null) throw new Error("no workbench");

  const tab = host.querySelector('[data-nyte-pane="one"]');
  const chat = host.querySelector("[data-nyte-stage-chat]");

  if (!tab || !chat) throw new Error("missing tab or chat");
  const hiddenTab = tab.getClientRects().length;

  flushSync(() => workbench.dispatch(FOLDER, { kind: "activate", id: "one" }));
  flushSync(() => workbench.dispatch(FOLDER, { kind: "toggle-maximized" }));
  const coveredChat = chat.getClientRects().length;

  flushSync(() => workbench.dispatch(FOLDER, { kind: "toggle-maximized" }));

  return JSON.stringify({
    hiddenTab,
    coveredChat,
    restored: tab.checkVisibility() && chat.checkVisibility(),
    panel: getComputedStyle(panel).backgroundColor,
    page: getComputedStyle(page).backgroundColor,
  });
}
