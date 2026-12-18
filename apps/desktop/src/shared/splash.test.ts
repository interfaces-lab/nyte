// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { afterEach, expect, test, vi } from "vitest";
import {
  REVEAL_BACKSTOP_MS,
  SPLASH_AFTER_MS,
  SPLASH_ATTRIBUTE,
  SPLASH_CONTINUE_ATTRIBUTE,
  SPLASH_HEAD,
  startingPage,
} from "./splash.ts";

const FRAME_MS = 1000 / 60;

function scripts(html: string): string[] {
  return [...html.matchAll(/<script>([\s\S]*?)<\/script>/gu)].map((match) => match[1] ?? "");
}

function run(source: string): void {
  // oxlint-disable-next-line typescript/no-implied-eval, no-new-func -- runs the page's inline script as the page would
  new Function(source)();
}

afterEach(() => {
  history.replaceState(null, "", "/");
  document.documentElement.removeAttribute(SPLASH_ATTRIBUTE);
  document.documentElement.removeAttribute(SPLASH_CONTINUE_ATTRIBUTE);
  document.documentElement.removeAttribute("style");
});

test("main can't show a window the page is about to show itself", () => {
  expect(SPLASH_AFTER_MS + 2 * FRAME_MS).toBeLessThan(REVEAL_BACKSTOP_MS);
});

test("a window's page carries the starting page's chase on, from where it had got to", () => {
  const [carry] = scripts(SPLASH_HEAD);

  history.replaceState(null, "", `/?chat=1#nyte-splash-since=${String(Date.now() - 1200)}`);
  run(carry ?? "");

  const root = document.documentElement;

  expect(root.getAttribute(SPLASH_ATTRIBUTE)).toBe("shown");
  expect(root.hasAttribute(SPLASH_CONTINUE_ATTRIBUTE)).toBe(true);
  expect(Number.parseFloat(root.style.getPropertyValue("--nyte-splash-phase"))).toBeLessThanOrEqual(
    -1200,
  );
  expect(location.hash).toBe("");
  expect(location.search).toBe("?chat=1");
});

test("a window's page keeps when the splash it carries on first showed", () => {
  const [carry] = scripts(SPLASH_HEAD);
  const since = Date.now() - 1200;

  history.replaceState(null, "", `/#nyte-splash-since=${String(since)}`);
  run(carry ?? "");

  expect(document.documentElement.getAttribute(SPLASH_CONTINUE_ATTRIBUTE)).toBe(String(since));
});

test("a window's page that loads before main showed the starting page carries no splash on", () => {
  const [carry] = scripts(SPLASH_HEAD);

  document.documentElement.setAttribute(SPLASH_ATTRIBUTE, "hold");
  history.replaceState(null, "", `/#nyte-splash-since=${String(Date.now() + 100)}`);
  run(carry ?? "");

  const root = document.documentElement;

  expect(root.getAttribute(SPLASH_ATTRIBUTE)).toBe("hold");
  expect(root.hasAttribute(SPLASH_CONTINUE_ATTRIBUTE)).toBe(false);
  expect(root.style.getPropertyValue("--nyte-splash-phase")).toBe("");
  expect(location.hash).toBe("");
});

test("a window main shows before its page has asked to be shown shows the splash, not an empty window", () => {
  const [carry] = scripts(SPLASH_HEAD);
  const root = document.documentElement;
  let state: DocumentVisibilityState = "hidden";
  const visibility = vi.spyOn(document, "visibilityState", "get").mockImplementation(() => state);

  try {
    root.setAttribute(SPLASH_ATTRIBUTE, "hold");
    run(carry ?? "");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.getAttribute(SPLASH_ATTRIBUTE)).toBe("hold");

    state = "visible";
    document.dispatchEvent(new Event("visibilitychange"));
    expect(root.getAttribute(SPLASH_ATTRIBUTE)).toBe("shown");
  } finally {
    visibility.mockRestore();
  }
});

test("a window's page with no splash before it leaves the splash to its gate", () => {
  const [carry] = scripts(SPLASH_HEAD);

  run(carry ?? "");
  expect(document.documentElement.hasAttribute(SPLASH_CONTINUE_ATTRIBUTE)).toBe(false);
});

test("the starting page keeps its chase's start in its address, counted from when main shows it", () => {
  const [carry] = scripts(startingPage());
  const before = Date.now();

  run(carry ?? "");

  const since = Number(location.hash.replace("#nyte-splash-since=", ""));

  expect(since).toBeGreaterThanOrEqual(before + REVEAL_BACKSTOP_MS);
  expect(since).toBeLessThan(Date.now() + REVEAL_BACKSTOP_MS + 50);
});

test("the starting page asks again when an ask stalls, and loads the app once the server answers", async () => {
  vi.useFakeTimers();
  const poll = scripts(startingPage()).at(-1) ?? "";
  const asks: RequestInit[] = [];
  const answers = [
    new Promise<Response>(() => undefined),
    Promise.resolve(new Response("", { status: 200 })),
  ];
  const fetch = (_url: string, init: RequestInit): Promise<Response> => {
    asks.push(init);

    return answers[asks.length - 1] ?? Promise.resolve(new Response("", { status: 502 }));
  };
  const reload = vi.fn();

  try {
    // oxlint-disable-next-line typescript/no-implied-eval, no-new-func -- runs the page's inline script with the page's fetch and location in hand
    new Function("fetch", "location", poll)(fetch, { href: "http://127.0.0.1/", reload });

    await vi.advanceTimersByTimeAsync(250);
    expect(asks).toHaveLength(1);

    await vi.advanceTimersByTimeAsync(10_000);
    expect(asks[0]?.signal?.aborted).toBe(true);
    expect(reload).toHaveBeenCalledOnce();
  } finally {
    vi.useRealTimers();
  }
});
