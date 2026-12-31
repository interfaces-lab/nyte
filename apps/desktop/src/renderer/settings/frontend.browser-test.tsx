import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { createRoot } from "react-dom/client";
import type { ShellFrontend } from "../../shared/bridge-contract.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import "../theme/tokens.stylex.ts";
import { FrontendSettings } from "./frontend.tsx";
import { settingsStyles } from "./settings.stylex.ts";

const styles = create({
  page: { backgroundColor: role.bgBase, height: "100vh", color: role.contentPrimary },
  narrow: { width: 460 },
});

/** Exercises folder choice, failed and successful connections, and restoration in Electron. */
export async function run(): Promise<string> {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const changes: ShellFrontend[] = [];
  const listeners = new Set<(value: ShellFrontend) => void>();
  const folder = "/Users/ada/Projects/nyte-ui/dist";
  const url = "http://localhost:5173";

  Object.assign(window, {
    nyteShell: {
      ...getShellBridge(),
      getFrontend: async () => ({ kind: "default" }),
      onFrontendChange: (listener: (value: ShellFrontend) => void) => {
        listeners.add(listener);

        return () => listeners.delete(listener);
      },
      pickFolder: async () => folder,
      setFrontend: async (next: ShellFrontend) => {
        changes.push(next);
        if (next.kind === "server" && next.url !== url) {
          throw new Error("Check the server address.");
        }
        for (const listener of listeners) listener(next);
      },
    },
  });

  try {
    applyDisplayMode("light");
    root.render(
      <main {...props(settingsStyles.content, styles.page)}>
        <div {...props(settingsStyles.contentInner)}>
          <FrontendSettings />
        </div>
      </main>,
    );
    await drawn(host, "Default frontend");
    const initial = button(host, "Connect").disabled;
    await capture("frontend-default");
    button(host, "Choose Folder…").click();
    await drawn(host, folder);
    await connect(host, "bad");
    await drawn(host, "Check the server address.");
    const input = host.querySelector("input");
    const invalid = input?.getAttribute("aria-invalid");
    const linked = document.getElementById(
      input?.getAttribute("aria-describedby") ?? "",
    )?.textContent;

    applyDisplayMode("dark");
    await capture("frontend-error");
    await connect(host, url);
    await drawn(host, url);
    const main = host.querySelector("main");

    if (!main) throw new Error("Missing Settings pane");
    main.className = props(settingsStyles.content, styles.page, styles.narrow).className ?? "";
    await capture("frontend-connected");
    const overflow = [...main.querySelectorAll("[data-settings-row], form")].some(
      (node) => node.scrollWidth > node.clientWidth,
    );

    button(host, "Restore Default").click();
    await drawn(host, "Default frontend");

    return JSON.stringify({ initial, changes, invalid, linked, overflow });
  } finally {
    root.unmount();
    host.remove();
    delete window.nyteShell;
  }
}

function button(host: HTMLElement, name: string): HTMLButtonElement {
  const found = [...host.querySelectorAll("button")].find((node) => node.textContent === name);

  if (!found) throw new Error(`Missing ${name}`);

  return found;
}

async function drawn(host: HTMLElement, value: string): Promise<void> {
  while (!host.textContent.includes(value)) await frame();
}

function frame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

async function connect(host: HTMLElement, url: string): Promise<void> {
  const input = host.querySelector("input");

  if (!input) throw new Error("Missing server address");
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set?.call(input, url);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await frame();
  button(host, "Connect").click();
}

async function capture(name: string): Promise<void> {
  if (window.rendererShot === undefined) return;
  await frame();
  const taken = Promise.withResolvers<void>();

  document.addEventListener("renderer-shot-taken", () => taken.resolve(), { once: true });
  window.rendererShot(name);
  await taken.promise;
}
