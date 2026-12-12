import assert from "node:assert/strict";
import type { WebContents } from "electron";
import { test } from "vitest";
import type { BrowserEvent } from "../shared/browser-contract.ts";
import { holderKey } from "../shared/browser-agent.ts";
import type { BrowserHolder } from "../shared/browser-agent.ts";
import { NO_WINDOW } from "./browser/browser-agent-surface.ts";
import type { AgentSurfaces } from "./browser/browser-agent-surface.ts";
import { createSurfaceRuntime } from "./browser/browser-runtime.ts";
import type { Surface } from "./browser/browser-surface.ts";
import { agentBrowserPages } from "./browser-service.ts";
import type { BrowserPages } from "./browser-service.ts";

interface Sent {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function fakeGuest(url: string): { readonly contents: WebContents; readonly sent: Sent[] } {
  const sent: Sent[] = [];
  const guest = {
    isDestroyed: () => false,
    isLoading: () => false,
    getURL: () => url,
    getTitle: () => "Test page",
    hostWebContents: null,
    focusedFrame: null,
    setBackgroundThrottling: () => undefined,
    on: () => guest,
    once: () => guest,
    off: () => guest,
    removeListener: () => guest,
    executeJavaScript: (script: string) =>
      Promise.resolve(script.includes("getBoundingClientRect") ? { x: 40, y: 60 } : "[r1] button"),
    debugger: {
      isAttached: () => true,
      attach: () => undefined,
      sendCommand: (method: string, params: Record<string, unknown>) => {
        sent.push({ method, params });

        return Promise.resolve({});
      },
    },
  };

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a fake guest with only the members the agent's steps touch
  return { contents: guest as unknown as WebContents, sent };
}

function fakeSurfaces(guest: WebContents | undefined) {
  const surfaces = new Map<string, Surface>();
  const events: BrowserEvent[] = [];
  const loads: string[] = [];

  const registry: AgentSurfaces = {
    emit: (event) => events.push(event),
    surface: (id) => surfaces.get(id),
    retain(id: string, holder: BrowserHolder) {
      const surface =
        surfaces.get(id) ??
        // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- a page with only the fields the agent's steps read
        ({
          id,
          holders: new Map(),
          runtime: createSurfaceRuntime(),
          guest: undefined,
          address: undefined,
          error: undefined,
          destroyed: false,
          operations: 0,
          pressed: [],
        } as unknown as Surface);

      surface.holders.set(holderKey(holder), holder);
      surfaces.set(id, surface);

      return surface;
    },
    release: (id) => {
      surfaces.delete(id);
    },
    load: (surface, url) => {
      surface.address = url;
      loads.push(url);
    },
    place: () => undefined,
    guest: () => Promise.resolve(guest),
    reclaimIdle: () => undefined,
    touch: () => undefined,
  };

  return { registry, surfaces, events, loads };
}

type Act = BrowserPages["act"];

function step(
  pages: BrowserPages,
  action: Parameters<Act>[0]["action"],
  args: Parameters<Act>[0]["args"] = {},
  chat = "chat_a",
): ReturnType<Act> {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the steps never reach the server, so the test lends them none
  const answering = {
    signal: new AbortController().signal,
    emit: () => undefined,
  } as unknown as Parameters<Act>[1];

  return pages.act({ chat, run: "run_a", action, args }, answering);
}

test("an agent's page is one the windows host, held for its chat and shown in its Browser tab", async () => {
  const { contents } = fakeGuest("https://example.com/");
  const { registry, surfaces, events, loads } = fakeSurfaces(contents);
  const pages = agentBrowserPages({ nyteHome: "/tmp/nyte-test", surfaces: registry });

  const opened = await step(pages, "open", { url: "https://example.com" });

  assert.equal(opened.page, "p1");
  assert.match(opened.text, /Test page\nhttps:\/\/example\.com\//u);
  assert.deepEqual(loads, ["https://example.com/"]);
  assert.deepEqual(events, [
    {
      kind: "browser_agent_opened",
      chat: "chat_a",
      surface: "agent:chat_a:p1",
      url: "https://example.com/",
    },
  ]);
  assert.deepEqual(
    [...(surfaces.get("agent:chat_a:p1")?.holders.keys() ?? [])],
    ["session:chat_a"],
  );

  pages.releaseAll();
  assert.equal(surfaces.size, 0);
});

test("a click goes into the page's guest through CDP, at the node's centre", async () => {
  const { contents, sent } = fakeGuest("https://example.com/");
  const { registry } = fakeSurfaces(contents);
  const pages = agentBrowserPages({ nyteHome: "/tmp/nyte-test", surfaces: registry });

  await step(pages, "open", { url: "https://example.com" });
  const clicked = await step(pages, "click", { ref: "r1" });

  assert.equal(clicked.text, "Clicked r1.");
  assert.deepEqual(
    sent.map(({ method, params }) => [method, params["type"], params["x"], params["y"]]),
    [
      ["Input.dispatchMouseEvent", "mousePressed", 40, 60],
      ["Input.dispatchMouseEvent", "mouseReleased", 40, 60],
    ],
  );
});

test("with no window to host the page, a step fails and says to open one", async () => {
  const { registry } = fakeSurfaces(undefined);
  const pages = agentBrowserPages({ nyteHome: "/tmp/nyte-test", surfaces: registry });

  await assert.rejects(step(pages, "open", { url: "https://example.com" }), new Error(NO_WINDOW));
});

test("a chat reaches only its own pages", async () => {
  const { contents } = fakeGuest("https://example.com/");
  const { registry } = fakeSurfaces(contents);
  const pages = agentBrowserPages({ nyteHome: "/tmp/nyte-test", surfaces: registry });

  await step(pages, "open", { url: "https://example.com" });

  await assert.rejects(
    step(pages, "snapshot", {}, "chat_b"),
    /No open browser page for this chat/u,
  );
});
