import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { WebContents } from "electron";
import type { ServiceHandlers } from "@nyte-ai/sdk/server";
import { agentSurface, webUrl } from "../../shared/browser-contract.ts";
import type { BrowserEvent, BrowserNavigationAction } from "../../shared/browser-contract.ts";
import type { BrowserHolder } from "../../shared/browser-agent.ts";
import {
  capturePageRetrying,
  keepingKeyboard,
  untilLeaving,
  waitForLoad,
} from "./browser-runtime.ts";
import { countHolders, liveGuest, pageAddress } from "./browser-surface.ts";
import type { Surface } from "./browser-surface.ts";
import type { HeldDialog } from "./page-dialogs.ts";
import { PageDriver } from "./page-driver.ts";

/** The part of the app windows' page registry that the agent's browser steps use. */
export interface AgentSurfaces {
  /** Sends a browser event to every app window. */
  readonly emit: (event: BrowserEvent) => void;
  /** Returns the open page with this ID, or `undefined` when there is none. */
  surface(id: string): Surface | undefined;
  /**
   * Returns the page with this ID, creating it when it doesn't exist, and adds `holder` to it. A
   * page stays open while anything holds it.
   */
  retain(id: string, holder: BrowserHolder): Surface;
  /** Removes `holder` from the page, and closes the page when nothing else holds it. */
  release(id: string, holder: BrowserHolder): void;
  /** Starts loading `url` in the page. It doesn't wait for the load to finish. */
  load(surface: Surface, url: string): void;
  /** Does what a toolbar button does to the page: goes back or forward, or reloads it. */
  navigate(input: { readonly surface: string; readonly action: BrowserNavigationAction }): void;
  /** Picks the app window that hosts the page, and tells the windows. */
  place(surface: Surface): void;
  /**
   * Resolves to the page's guest web contents once a window has mounted it. Resolves to
   * `undefined` if the page closes, `signal` aborts, or no guest appears within ten seconds.
   */
  guest(surface: Surface, signal?: AbortSignal): Promise<WebContents | undefined>;
  /** The Browser tabs the person shares with the agents of `folder`. */
  sharedWith(folder: string): readonly Surface[];
  /** Closes the least recently used idle agent pages beyond the warm pool's limit. */
  reclaimIdle(): void;
  /** Marks the page as just used, so {@link AgentSurfaces.reclaimIdle} closes it last. */
  touch(surface: Surface): void;
}

/** Each chat's agent pages, and the `browser.act` handler that drives them. */
export interface BrowserPages {
  /**
   * Runs one browser tool step, such as open, click or snapshot, for a chat. A step without a
   * `page` argument acts on the chat's latest page.
   */
  readonly act: ServiceHandlers<"browser">["browser.act"];
  /** Returns the chats whose agents have a page open. */
  chats(): readonly string[];
  /** Releases every agent page. A page closes unless a Browser tab still shows it. */
  releaseAll(): void;
}

interface Step {
  readonly action: string;
  readonly page?: string;
  readonly url?: string;
  readonly new?: boolean;
  readonly to?: "back" | "forward" | "reload";
  readonly all?: boolean;
  readonly ref?: string;
  readonly button?: "left" | "right" | "middle";
  readonly double?: boolean;
  readonly text?: string;
  readonly clear?: boolean;
  readonly submit?: boolean;
  readonly key?: string;
  readonly direction?: "up" | "down" | "top" | "bottom";
  readonly pages?: number;
  readonly for?: "loaded" | "text" | "delay";
  readonly gone?: boolean;
  readonly ms?: number;
  readonly limit?: number;
  readonly accept?: boolean;
  readonly expression?: string;
  readonly steps?: readonly Step[];
}

interface Page {
  readonly id: string;
  readonly shared?: true;
  readonly surface: Surface;
}

/** The error a browser step fails with when no app window is open to host its page. */
export const NO_WINDOW =
  "No Nyte window is open to show the browser in. Open a Nyte window and try again.";

const STAYED =
  "The page has changes the owner made and hasn't saved, so it didn't leave. Ask them before leaving it.";

const OPEN_LOAD_MS = 10_000;
const TEXT_POLL_MS = 250;
const MAX_WAIT_MS = 30_000;
const DEFAULT_TEXT_WAIT_MS = 10_000;

function formatResult(value: unknown): string {
  if (typeof value === "string") return value;
  if (typeof value === "bigint") return String(value);

  try {
    return JSON.stringify(value, null, 2) ?? String(value);
  } catch {
    return "[unserializable]";
  }
}

function required<Key extends keyof Step>(step: Step, key: Key): NonNullable<Step[Key]> {
  const value = step[key];

  if (value === undefined || value === "") throw new Error(`${step.action} needs ${key}.`);

  return value;
}

async function doStep(driver: PageDriver, step: Step): Promise<string> {
  switch (step.action) {
    case "click": {
      const ref = required(step, "ref");

      await driver.click(ref, step.button ?? "left", step.double === true ? 2 : 1);

      return `Clicked ${ref}.`;
    }

    case "type": {
      const ref = required(step, "ref");

      await driver.type(ref, step.text ?? "", step.clear === true);
      if (step.submit === true) await driver.press("Enter", ref);

      return `Typed into ${ref}.`;
    }

    case "press": {
      const key = required(step, "key");

      await driver.press(key, step.ref);

      return `Pressed ${key}.`;
    }

    case "scroll": {
      const direction = required(step, "direction");

      return (await driver.scroll(step.ref, direction, step.pages ?? 1))
        ? `Scrolled ${direction}.`
        : `Nothing scrolled ${direction}: it is at the end, or doesn't scroll.`;
    }

    default:
      throw new Error(`steps can't ${step.action}.`);
  }
}

function targetUrl(url: string): string {
  const target = webUrl(url);

  if (target === undefined) throw new Error("Only http and https URLs can be opened");

  return target;
}

function dialogNotice({ kind, message }: HeldDialog): string {
  return `The page is waiting on ${kind === "alert" ? "an alert" : `a ${kind}`}: ${JSON.stringify(message)}. Answer it with dialog.`;
}

/**
 * Creates the agent's browser. Each chat's agent pages are ordinary pages in the app windows'
 * registry, shown in that chat's Browser tab, and `act` drives them step by step.
 */
export function agentBrowserPages(options: {
  /** The Nyte home folder. Captures are written under its `cache/browser` folder. */
  readonly nyteHome: string;
  /** The app windows' page registry, which holds the agent's pages beside the Browser tabs'. */
  readonly surfaces: AgentSurfaces;
  /** The folder a chat works in, whose shared Browser tabs its agent may use. */
  readonly folder: (chat: string) => Promise<string | undefined>;
}): BrowserPages {
  const captureDir = join(options.nyteHome, "cache", "browser");
  const { surfaces } = options;
  const chats = new Map<string, { readonly pages: Set<string>; last: string | undefined }>();
  const drivers = new WeakMap<WebContents, PageDriver>();
  const interrupted = new WeakMap<Surface, Promise<string>>();
  let nextPage = 1;

  const openPage = (chat: string, url: string, another: boolean): Page => {
    const held = chats.get(chat) ?? { pages: new Set<string>(), last: undefined };
    const last =
      held.last === undefined ? undefined : surfaces.surface(agentSurface(chat, held.last));

    const busy = last !== undefined && last.operations > 0;

    if (!another && last?.dialogs.held !== undefined) {
      throw new Error(dialogNotice(last.dialogs.held));
    }

    const id = (another || busy ? undefined : held.last) ?? `p${String(nextPage++)}`;
    const surface = surfaces.retain(agentSurface(chat, id), { kind: "session", session: chat });

    surfaces.load(surface, url);

    if (countHolders(surface, "tab") === 0) {
      surfaces.emit({ kind: "browser_agent_opened", chat, surface: surface.id, url });
    }
    chats.set(chat, held);
    held.pages.add(id);
    held.last = id;

    return { id, surface };
  };

  const sharedPages = async (chat: string): Promise<readonly Page[]> => {
    const folder = await options.folder(chat).catch(() => undefined);

    return folder === undefined
      ? []
      : surfaces
          .sharedWith(folder)
          .flatMap((surface) =>
            surface.shared === undefined ? [] : [{ id: surface.shared, surface, shared: true }],
          );
  };

  const openPages = async (chat: string): Promise<string> => {
    const pages = [...(chats.get(chat)?.pages ?? [])].flatMap((id) => {
      const surface = surfaces.surface(agentSurface(chat, id));

      return surface === undefined ? [] : [`${id} ${pageAddress(surface) ?? ""}`.trim()];
    });

    const shared = (await sharedPages(chat)).map(
      ({ id, surface }) => `${id} ${pageAddress(surface) ?? ""}`,
    );

    return [
      pages.length === 0 ? "No pages are open." : `Open pages: ${pages.join(", ")}.`,
      ...(shared.length === 0 ? [] : [`Tabs the owner shares: ${shared.join(", ")}.`]),
    ].join(" ");
  };

  const closePages = (chat: string, ids: readonly string[]): void => {
    const held = chats.get(chat);

    for (const id of ids) {
      const surface = agentSurface(chat, id);

      surfaces.surface(surface)?.dialogs.held?.answer(false);
      held?.pages.delete(id);
      surfaces.release(surface, { kind: "session", session: chat });
      surfaces.emit({ kind: "browser_agent_closed", surface });
    }

    if (held?.last !== undefined && !held.pages.has(held.last)) held.last = [...held.pages].at(-1);
  };

  const findPage = async (chat: string, page: string | undefined): Promise<Page> => {
    const held = chats.get(chat);
    const id = page ?? held?.last;
    const surface =
      id === undefined || held?.pages.has(id) !== true
        ? undefined
        : surfaces.surface(agentSurface(chat, id));

    if (id === undefined || surface === undefined || surface.destroyed) {
      const shared = (await sharedPages(chat)).find((each) => each.id === page);

      if (shared !== undefined) return shared;

      throw new Error(
        page === undefined
          ? `This chat has opened no page. Call open first, or name a page. ${await openPages(chat)}`
          : `Browser page "${page}" was not found. ${await openPages(chat)}`,
      );
    }

    return { id, surface };
  };

  const operate = async <T>(
    { id, surface, shared }: Page,
    signal: AbortSignal,
    run: (contents: WebContents) => Promise<T>,
  ): Promise<T> => {
    surface.operations += 1;
    surfaces.touch(surface);
    surfaces.place(surface);

    try {
      const contents = await surfaces.guest(surface, signal);

      if (contents === undefined || contents.isDestroyed()) {
        signal.throwIfAborted();
        throw new Error(surface.destroyed ? `Browser page "${id}" was closed.` : NO_WINDOW);
      }
      contents.setBackgroundThrottling(false);
      surfaces.reclaimIdle();

      const result = await run(contents);

      if (shared === true && surface.shared !== id) {
        throw new Error(`The owner stopped sharing ${id}.`);
      }

      return result;
    } finally {
      surface.operations -= 1;
      surfaces.touch(surface);
      if (surface.operations === 0) liveGuest(surface)?.setBackgroundThrottling(true);
      surfaces.place(surface);
      surfaces.reclaimIdle();
    }
  };

  const untilDialog = ({ surface }: Page, work: Promise<string>): Promise<string> =>
    Promise.race([
      work,
      surface.dialogs.opened.then((dialog) => {
        interrupted.set(surface, work);

        return dialogNotice(dialog);
      }),
    ]);

  const drive = (
    page: Page,
    signal: AbortSignal,
    run: (driver: PageDriver, contents: WebContents) => Promise<string>,
  ): Promise<string> =>
    operate(page, signal, async (contents) => {
      const { held } = page.surface.dialogs;

      if (held !== undefined) throw new Error(dialogNotice(held));
      const driver = drivers.get(contents) ?? new PageDriver(contents);

      drivers.set(contents, driver);
      await driver.start();

      return untilDialog(page, run(driver, contents));
    });

  const doSteps = (page: Page, signal: AbortSignal, steps: readonly Step[]): Promise<string> => {
    page.surface.pressed.splice(0);
    page.surface.stayed = false;

    return drive(page, signal, async (driver, contents) => {
      const url = contents.getURL();
      const said: string[] = [];
      let failed = false;
      const { errors, choseFile } = await driver.settled(() =>
        keepingKeyboard(contents, async () => {
          for (const [index, step] of steps.entries()) {
            const left = `Steps from ${String(index + 1)} on weren't done`;

            if (index > 0 && contents.isLoadingMainFrame()) {
              said.push(`${left}: the page is changing.`);

              return;
            }

            try {
              said.push(await doStep(driver, step));
            } catch (cause) {
              const reason = cause instanceof Error ? cause.message : String(cause);

              failed = true;
              said.push(steps.length === 1 ? reason : `${left}: ${reason}`);

              return;
            }
          }
        }),
      );

      if (contents.getURL() !== url) {
        said.push(`Now at ${contents.getURL()} (${contents.getTitle()}).`);
      }

      if (page.surface.stayed) said.push(STAYED);

      if (choseFile) {
        said.push("The page asked for a file. Only the person can choose one: ask them to.");
      }

      if (errors.length > 0) said.push("New errors in the console:", ...errors);
      said.push(await driver.changes());

      if (failed) throw new Error(said.join("\n"));

      return said.join("\n");
    });
  };

  const arrive = async (
    { surface }: Page,
    signal: AbortSignal,
    driver: PageDriver,
    contents: WebContents,
  ): Promise<string> => {
    await waitForLoad(contents, OPEN_LOAD_MS, signal, true);
    const { error } = surface;

    if (error !== undefined) {
      throw new Error(
        `${pageAddress(surface) ?? "The page"} did not load: ${error.description} (${String(error.code)}).`,
      );
    }

    return `${contents.getTitle()}\n${contents.getURL()}\n\n${await driver.snapshot()}`.trim();
  };

  const act: BrowserPages["act"] = async (params, { signal }) => {
    const { action, chat } = params;
    // oxlint-disable-next-line typescript/consistent-type-assertions -- the server checked the args against the browser tool's schema
    const args = { ...params.args, action } as Step;

    if (action === "open") {
      const page = openPage(chat, targetUrl(required(args, "url")), args.new === true);
      const text = await drive(page, signal, (driver, contents) =>
        arrive(page, signal, driver, contents),
      );

      return { text, page: page.id };
    }

    if (action === "close") {
      const page = args.all === true ? undefined : await findPage(chat, args.page);

      if (page?.shared === true) {
        throw new Error(`${page.id} is the owner's own tab. Only they can close it.`);
      }
      const ids = page === undefined ? [...(chats.get(chat)?.pages ?? [])] : [page.id];

      closePages(chat, ids);

      return { text: `Closed ${ids.join(", ") || "nothing"}. ${await openPages(chat)}` };
    }

    if (action === "pages") return { text: await openPages(chat) };

    const page = await findPage(chat, args.page);
    const answer = (text: string): { text: string; page: string } => ({ text, page: page.id });

    switch (action) {
      case "navigate": {
        const { to } = args;

        if ((to === undefined) === (args.url === undefined)) {
          throw new Error("navigate needs a url, or to: back, forward or reload.");
        }
        const url = args.url === undefined ? undefined : targetUrl(args.url);

        return answer(
          await drive(page, signal, async (driver, contents) => {
            const { navigationHistory } = contents;

            if (to === "back" && !navigationHistory.canGoBack()) {
              throw new Error("The page has nothing to go back to.");
            }

            if (to === "forward" && !navigationHistory.canGoForward()) {
              throw new Error("The page has nothing to go forward to.");
            }

            page.surface.stayed = false;

            const left = await untilLeaving(contents, () => {
              if (url !== undefined) surfaces.load(page.surface, url);
              else if (to !== undefined) {
                surfaces.navigate({ surface: page.surface.id, action: to });
              }
            });
            await waitForLoad(contents, OPEN_LOAD_MS, signal, true);

            if (page.surface.stayed) throw new Error(STAYED);

            if (!left) throw new Error("The page didn't go anywhere. Try again.");

            return arrive(page, signal, driver, contents);
          }),
        );
      }

      case "snapshot":
        return answer(await drive(page, signal, (driver) => driver.snapshot(args.ref)));

      case "click":
      case "type":
      case "press":
      case "scroll":
        return answer(await doSteps(page, signal, [args]));

      case "steps":
        return answer(await doSteps(page, signal, required(args, "steps")));

      case "dialog": {
        const { surface } = page;
        const { held } = surface.dialogs;

        if (held === undefined) throw new Error("The page has no dialog open.");
        held.answer(required(args, "accept"));
        const work = interrupted.get(surface);

        interrupted.delete(surface);

        return answer(
          await (work === undefined
            ? drive(page, signal, (driver) => driver.changes())
            : operate(page, signal, () => untilDialog(page, work))),
        );
      }

      case "wait": {
        const waitFor = required(args, "for");

        if (waitFor === "loaded") {
          return answer(
            await drive(page, signal, async (driver, contents) => {
              await waitForLoad(contents, MAX_WAIT_MS, signal);

              return `${contents.isLoading() ? "The page is still loading." : "The page finished loading."}\n${await driver.changes()}`;
            }),
          );
        }

        if (waitFor === "delay") {
          const delayMs = Math.min(MAX_WAIT_MS, Math.max(0, args.ms ?? 0));

          await sleep(delayMs, undefined, { signal });

          return answer(`Waited ${delayMs} ms.`);
        }

        const needle = required(args, "text");
        const gone = args.gone === true;
        const timeoutMs = Math.min(MAX_WAIT_MS, Math.max(100, args.ms ?? DEFAULT_TEXT_WAIT_MS));

        return answer(
          await drive(page, signal, async (driver) => {
            const deadline = performance.now() + timeoutMs;
            const shown = JSON.stringify(needle).slice(1, -1);
            const shows = (): Promise<boolean> =>
              driver.text().then(
                (text) => text.includes(shown),
                () => gone,
              );

            while ((await shows()) === gone) {
              if (performance.now() > deadline) throw new Error("Timed out waiting for text.");
              await sleep(TEXT_POLL_MS, undefined, { signal });
            }

            return `Text "${needle}" ${gone ? "disappeared" : "appeared"}.\n${await driver.changes()}`;
          }),
        );
      }

      case "console": {
        const lines = page.surface.consoleLines;
        const shown = lines.slice(-Math.min(200, Math.max(1, args.limit ?? 50)));

        if (args.clear === true) lines.length = 0;

        return answer(shown.length === 0 ? "(no console output)" : shown.join("\n"));
      }

      case "capture": {
        const image = await operate(page, signal, (contents) => capturePageRetrying(contents));

        if (image === undefined) throw new Error(`Page ${page.id} could not be captured.`);
        mkdirSync(captureDir, { recursive: true });
        const path = join(captureDir, `${page.id}-${Date.now()}.png`);

        writeFileSync(path, image.toPNG());

        return { ...answer(`Captured page ${page.id}.`), image: path };
      }

      case "evaluate": {
        const expression = required(args, "expression");

        return answer(
          await drive(page, signal, async (driver) =>
            formatResult(await driver.evaluate(expression, args.ref)),
          ),
        );
      }

      default: {
        const _exhaustive: never = action;

        throw new Error(`Unsupported browser action: ${String(_exhaustive)}`);
      }
    }
  };

  return {
    act,
    chats: () =>
      [...chats].flatMap(([chat, { pages }]) =>
        [...pages].some((id) => surfaces.surface(agentSurface(chat, id))?.destroyed === false)
          ? [chat]
          : [],
      ),
    releaseAll() {
      for (const [chat, { pages }] of chats) {
        for (const id of pages) {
          surfaces.release(agentSurface(chat, id), { kind: "session", session: chat });
        }
      }
      chats.clear();
    },
  };
}
