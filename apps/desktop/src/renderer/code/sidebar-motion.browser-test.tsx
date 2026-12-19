import type { Connection } from "@nyte-ai/sdk/connect";
import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/global.css";
import "../theme/tokens.stylex.ts";
import { App } from "./app.tsx";
import { applyAppearance } from "./appearance.ts";
import { deviceSettings } from "./settings/device.ts";

const FOLDER = "/tmp/nyte-sidebar-motion";

function stubConnection(): Connection {
  const openState = {
    kind: "open" as const,
    server: { version: "0.4.0", api: 1 },
    sameSchema: true,
  };
  const stub = {
    state: { get: () => openState, subscribe: (): (() => void) => () => {} },
    wake: () => {},
    close: () => {},
    call: (): Promise<unknown> => new Promise(() => {}),
    watch: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }),
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- App only needs a connection that never answers.
  return stub as unknown as Connection;
}

const nextFrame = (): Promise<void> =>
  new Promise((resolve) => {
    requestAnimationFrame(() => resolve());
  });

const wait = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

function required<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`No ${what}`);

  return value;
}

async function toggle(main: HTMLElement, explorer: HTMLElement, label: string) {
  const from = main.getBoundingClientRect().left;
  const edges = new Set<number>();

  required(document.querySelector<HTMLElement>(`[aria-label="${label}"]`), label).click();

  for (let frame = 0; frame < 40; frame += 1) {
    await nextFrame();
    edges.add(Math.round(main.getBoundingClientRect().left));
  }
  await wait(100);

  return {
    from: Math.round(from),
    to: Math.round(main.getBoundingClientRect().left),
    frames: edges.size,
    explorer: getComputedStyle(explorer).visibility,
  };
}

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  applyAppearance(deviceSettings);

  const host = document.createElement("div");

  host.style.cssText = "width:100vw;height:100vh;display:flex;";
  document.body.append(host);
  const root = createRoot(host);

  try {
    root.render(
      <TooltipProvider>
        <App
          connection={stubConnection()}
          folder={FOLDER}
          settings={deviceSettings}
          initialSidebarOpen={true}
        />
      </TooltipProvider>,
    );
    await wait(350);

    const main = required(document.querySelector<HTMLElement>("main"), "editor stage");
    const explorer = required(
      document.querySelector<HTMLElement>('aside[aria-label="Explorer"]'),
      "explorer",
    );
    const hide = await toggle(main, explorer, "Hide sidebar");
    const show = await toggle(main, explorer, "Show sidebar");

    return JSON.stringify({ hide, show });
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  } finally {
    root.unmount();
    host.remove();
  }
}
