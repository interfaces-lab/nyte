import type { Connection } from "@nyte-ai/sdk/connect";
import type { ExtensionsMCPView, ResourcesCatalog } from "@nyte-ai/sdk/server";
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { settle } from "../../../test/settle.ts";

/** What a fake connection was asked to do. */
export interface Fake {
  readonly sent: { readonly method: string; readonly params: unknown }[];
  readonly watched: { readonly method: string; readonly params: unknown }[];
  readonly connection: Connection;
}

/** The home folder of the skills the fixtures list. */
export const HOME = "/Users/ada";

/** The folder of the project skills the fixtures list. */
export const REPO = "/Users/ada/Developer/nyte";

/** A connected server over HTTP. */
export const github: ExtensionsMCPView = {
  name: "github",
  url: "https://api.githubcopilot.com/mcp/",
  state: "connected",
  tools: Array.from({ length: 38 }, (_, index) => `tool_${String(index)}`),
};

/** A command server that didn't start. */
export const postgres: ExtensionsMCPView = {
  name: "postgres",
  command: "postgres-mcp",
  args: ["--dsn", "postgresql://localhost/nyte"],
  env: { PGUSER: "nyte" },
  state: "failed",
  error: "spawn postgres-mcp ENOENT",
  tools: [],
};

/** A command server turned off. */
export const sentry: ExtensionsMCPView = {
  name: "sentry",
  command: "npx",
  args: ["-y", "@sentry/mcp-server"],
  disabled: true,
  state: "off",
  tools: [],
};

/** One project skill in REPO and one home skill. */
export const catalog: ResourcesCatalog = {
  home: HOME,
  trusted: true,
  context_files: [],
  skills: [
    {
      name: "nyte-styles",
      description: "StyleX tokens, cascade layers and materials",
      scope: "project",
      path: `${REPO}/.agents/skills/nyte-styles/SKILL.md`,
    },
    {
      name: "unslop",
      description: "Cut AI tells from any writing",
      scope: "user",
      path: `${HOME}/.agents/skills/unslop/SKILL.md`,
    },
  ],
};

/** A connection that answers mcp.watch and catalog.watch with the feeds given, and records calls. */
export function fakeConnection(feeds: {
  readonly servers?: readonly ExtensionsMCPView[];
  readonly catalog?: ResourcesCatalog | Error;
  readonly fail?: (method: string) => Error | undefined;
}): Fake {
  const sent: Fake["sent"] = [];
  const watched: Fake["watched"] = [];
  const stub = {
    state: { get: () => ({ kind: "open" }), subscribe: () => () => undefined },
    supports: () => false,
    async *watch(method: string, params: unknown, options: { readonly signal: AbortSignal }) {
      watched.push({ method, params });
      const snapshot =
        method === "mcp.watch"
          ? { servers: feeds.servers ?? [] }
          : method === "catalog.watch"
            ? feeds.catalog
            : undefined;

      if (snapshot instanceof Error) throw snapshot;

      if (snapshot !== undefined) yield snapshot;
      await new Promise((resolve) => options.signal.addEventListener("abort", resolve));
    },
    call: (method: string, params: unknown) => {
      sent.push({ method, params });
      const failure = feeds.fail?.(method);

      return failure === undefined ? Promise.resolve({}) : Promise.reject(failure);
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal stub for the watches and calls the MCP Servers and Skills pages make.
  return { sent, watched, connection: stub as unknown as Connection };
}

const mounted: (() => void)[] = [];

/** Mounts a page and lets its feeds answer. */
export async function render(page: ReactElement): Promise<void> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);

  act(() => root.render(page));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  await settle();
}

/** Unmounts every page `render` mounted. */
export function unmountAll(): void {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.innerHTML = "";
}

/** The button whose text is the label. */
export function button(label: string, within: ParentNode = document): HTMLButtonElement {
  const found = [...within.querySelectorAll("button")].find(
    (candidate) => candidate.textContent.trim() === label,
  );
  if (found === undefined) throw new Error(`No ${label} button`);

  return found;
}

/** The input or textarea a label names. */
export function field(label: string): HTMLInputElement | HTMLTextAreaElement {
  const target = [...document.querySelectorAll("label")].find(
    (candidate) => candidate.textContent === label,
  )?.htmlFor;
  const found = target === undefined ? null : document.getElementById(target);

  if (!(found instanceof HTMLInputElement || found instanceof HTMLTextAreaElement)) {
    throw new Error(`No ${label} field`);
  }

  return found;
}

/** Types a value into a field as React hears it. */
export async function type(
  into: HTMLInputElement | HTMLTextAreaElement,
  value: string,
): Promise<void> {
  const prototype =
    into instanceof HTMLTextAreaElement
      ? HTMLTextAreaElement.prototype
      : HTMLInputElement.prototype;

  await act(async () => {
    Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(into, value);
    into.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

/** Clicks and lets what it started settle. */
export async function click(target: HTMLElement): Promise<void> {
  await act(async () => target.click());
  await settle();
}

/** The list row that starts with the name. */
export function findRow(name: string): HTMLElement {
  const row = [...document.querySelectorAll<HTMLElement>('[role="listitem"]')].find((candidate) =>
    candidate.textContent.startsWith(name),
  );
  if (row === undefined) throw new Error(`No ${name} row`);

  return row;
}
