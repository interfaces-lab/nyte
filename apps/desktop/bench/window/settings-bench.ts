import { setTimeout as sleep } from "node:timers/promises";
import type { BenchApp } from "./bench-app.ts";
import { waitFor } from "./bench-driver.ts";
import type { Context } from "./bench-driver.ts";
import { spread } from "./window-report.ts";
import type { Spread } from "./window-report.ts";

export interface SettingsReport {
  readonly askedToShowMs: Spread;
  readonly showToFrameMs: Spread;
}

const PAGES = { general: "General", appearance: "Appearance", models: "Models", usage: "Usage" };

export function warmSettingsWindow(app: BenchApp): Promise<number> {
  return waitFor(
    async () =>
      (await app.evaluate(
        ({ webContents }) =>
          webContents
            .getAllWebContents()
            .find((one) => one.getURL().includes("settings.html") && !one.isLoading())?.id ?? null,
      )) ?? undefined,
    "the hidden Settings window",
  );
}

export async function settingsOpens(
  context: Context,
  app: BenchApp,
  main: number,
): Promise<SettingsReport> {
  const settings = await warmSettingsWindow(app);
  const askedToShow: number[] = [];
  const showToFrame: number[] = [];

  for (let index = 0; index < context.options.newWindows; index += 1) {
    const pages = Object.entries(PAGES);
    const [page, title] = pages[index % pages.length] ?? ["general", "General"];
    const opened = await app.evaluate(
      async ({ BrowserWindow, webContents }, ask, bench) => {
        const contents = webContents.fromId(ask.settings);
        const window = contents === undefined ? null : BrowserWindow.fromWebContents(contents);

        if (contents === undefined || window === null) throw new Error("Settings isn't loaded");
        const shown = new Promise<number>((done, failed) => {
          setTimeout(() => failed(new Error("Settings never showed")), 10_000);
          window.once("show", () => done(performance.now()));
        });
        const asked = performance.now();

        await webContents
          .fromId(ask.main)
          ?.executeJavaScript(`window.nyteShell.openSettings(${JSON.stringify(ask.page)})`);
        const shownAt = await shown;
        const seen = await contents.executeJavaScript(`new Promise((done) => {
          requestAnimationFrame(() => requestAnimationFrame(() => done({
            title: document.querySelector("h1")?.textContent ?? null,
            splash: document.getElementById("nyte-splash") !== null,
          })));
        })`);
        const frameAt = performance.now();

        await bench.capture(window, `settings-${ask.page}`);

        return { ...seen, askedToShowMs: shownAt - asked, showToFrameMs: frameAt - shownAt };
      },
      { main, settings, page },
    );

    if (opened.title !== title || opened.splash) {
      throw new Error(`Settings opened wrong on ${page}: ${JSON.stringify(opened)}`);
    }
    askedToShow.push(opened.askedToShowMs);
    showToFrame.push(opened.showToFrameMs);
    console.log(`settings ${page}: ${JSON.stringify(opened)}`);
    await app.evaluate(({ BrowserWindow, webContents }, id) => {
      const contents = webContents.fromId(id);

      if (contents !== undefined) BrowserWindow.fromWebContents(contents)?.close();
    }, settings);
    await sleep(500);
  }

  const loads = await app.evaluate(
    (_electron, id, bench) =>
      bench.windows.get(id)?.events.filter(({ name }) => name === "did-finish-load").length ?? 0,
    settings,
  );

  if (loads !== 1) throw new Error(`Settings loaded ${String(loads)} times instead of once`);

  return {
    askedToShowMs: spread(askedToShow),
    showToFrameMs: spread(showToFrame),
  };
}
