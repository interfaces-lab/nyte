import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { ControlScope } from "@nyte-ai/ui/control-scope";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import "../shell/workbench-tabs.ts";
import { workbench } from "../workbench/store.ts";
import { WorkbenchTabStrip } from "../workbench/workbench-tab-strip.tsx";

const VIEW = "/work/strip-scroll";

const TABS = ["one", "two", "three", "four", "five"];

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`No ${what}`);

  return value;
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  const host = document.createElement("div");
  host.style.width = "360px";
  document.body.append(host);

  for (const id of TABS) {
    workbench.dispatch(VIEW, {
      kind: "add",
      tab: { id, kind: "browser", url: "about:blank", surface: null },
      activate: true,
    });
  }

  const root = createRoot(host);
  root.render(
    <TooltipProvider>
      <ControlScope size="sm">
        <WorkbenchTabStrip viewKey={VIEW} />
      </ControlScope>
    </TooltipProvider>,
  );
  await wait(200);

  const list = required(host.querySelector<HTMLElement>('[role="tablist"]'), "tab list");
  const scroller = required(list.closest<HTMLElement>("[data-scroll-strip]"), "scroller");
  const state = () => {
    const view = scroller.getBoundingClientRect();
    const selected = required(
      list.querySelector<HTMLElement>('[aria-selected="true"]')?.parentElement,
      "selected tab",
    ).getBoundingClientRect();

    return {
      whole: selected.left > view.left - 1 && selected.right < view.right + 1,
      fade: getComputedStyle(scroller).maskImage.replaceAll("rgba(0, 0, 0, 0)", "clear"),
    };
  };

  const activate = async (id: string) => {
    workbench.dispatch(VIEW, { kind: "activate", id });
    await wait(200);

    return state();
  };

  const last = state();
  const first = await activate("one");
  await activate("three");

  host.style.width = "280px";
  await wait(200);
  const narrowed = state();

  await activate("one");
  scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: 60, bubbles: true }));
  const wheeled = scroller.scrollLeft;

  host.style.width = "900px";
  await wait(200);
  const roomy = state();

  return JSON.stringify({ last, first, narrowed, wheeled, roomy });
}
