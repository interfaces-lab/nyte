import { rm } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import type { BenchApp } from "./bench-app.ts";
import { launch, records, waitFor } from "./bench-driver.ts";
import type { Context } from "./bench-driver.ts";
import { scratchFolder } from "./bench-server.ts";

export interface OnboardingLook {
  readonly name: string;
  readonly pages: readonly string[];
  readonly preview: string;
  readonly opened: string;
  readonly sideBySide: string;
  /** Mean of the largest channel difference per pixel, 0 to 255, outside the window's buttons. */
  readonly meanDiff: number;
  /** The share of pixels whose largest channel differs by more than 32. */
  readonly overDiff: number;
}

export interface OnboardingReport {
  readonly looks: readonly OnboardingLook[];
}

interface Look {
  readonly name: string;
  readonly mode: "Light" | "Dark";
  readonly preset: string;
}

const LOOKS: readonly Look[] = [
  { name: "dark-nyte", mode: "Dark", preset: "nyte" },
  { name: "light-claude", mode: "Light", preset: "claude" },
  { name: "dark-vesper", mode: "Dark", preset: "vesper" },
];

const SETTLE_MS = 900;

function press(app: BenchApp, id: number, label: string): Promise<boolean> {
  return app.inPage<boolean>(
    id,
    `(() => {
      const button = [...document.querySelectorAll("[data-onboarding] button")]
        .find((one) => one.textContent.trim().startsWith(${JSON.stringify(label)}) && !one.disabled
          && one.getAttribute("aria-disabled") !== "true");
      if (button === undefined) return false;
      button.click();
      return true;
    })()`,
  );
}

function title(app: BenchApp, id: number): Promise<string | null> {
  return app.inPage<string | null>(
    id,
    `document.querySelector("[data-onboarding] h1")?.textContent ?? null`,
  );
}

async function capture(app: BenchApp, id: number, name: string): Promise<string> {
  const shot = await app.evaluate(
    async ({ BrowserWindow, webContents }, ask, main) => {
      const contents = webContents.fromId(ask.id);
      const window = contents === undefined ? null : BrowserWindow.fromWebContents(contents);

      if (window === null) throw new Error("The onboarding window is gone");

      return (await main.capture(window, ask.name))?.file ?? null;
    },
    { id, name },
  );

  if (shot === null) throw new Error(`Couldn't capture ${name}`);

  return shot;
}

async function toLook(app: BenchApp, id: number, shoot: boolean): Promise<string[]> {
  const pages: string[] = [];

  for (let step = 0; step < 4; step += 1) {
    const heading = await waitFor(
      async () => (await title(app, id)) ?? undefined,
      "an onboarding page",
    );

    pages.push(heading);
    if (shoot) {
      await sleep(SETTLE_MS);
      await capture(app, id, `onboarding-page-${String(pages.length)}`);
    }
    if (heading === "Choose a look") return pages;
    if (!(await press(app, id, "Continue")) && !(await press(app, id, "Skip"))) {
      throw new Error(`Onboarding is stuck on "${heading}"`);
    }
    await waitFor(
      async () => ((await title(app, id)) === heading ? undefined : true),
      `a page after "${heading}"`,
    );
  }
  throw new Error(`Onboarding never reached the look page: ${pages.join(" → ")}`);
}

async function choose(app: BenchApp, id: number, look: Look): Promise<void> {
  const picked = await app.inPage<boolean>(
    id,
    `(() => {
      const mode = [...document.querySelectorAll('[data-onboarding] [aria-label="Mode"] button')]
        .find((one) => one.textContent.trim() === ${JSON.stringify(look.mode)});
      mode?.click();
      return mode !== undefined;
    })()`,
  );

  if (!picked) throw new Error(`There is no ${look.mode} mode to pick`);
  await sleep(SETTLE_MS);
  const preset = await app.inPage<boolean>(
    id,
    `(() => {
      const tile = document.querySelector('[data-onboarding] input[type="radio"][value=${JSON.stringify(look.preset)}]');
      tile?.click();
      return tile !== null;
    })()`,
  );

  if (!preset) throw new Error(`There is no ${look.preset} theme to pick`);
  await sleep(SETTLE_MS);
}

interface Compared {
  readonly meanDiff: number;
  readonly overDiff: number;
  readonly preview: string;
  readonly opened: string;
  readonly sideBySide: string;
}

function compare(
  app: BenchApp,
  input: {
    readonly look: string;
    readonly opened: string;
    readonly slot: { x: number; y: number; width: number; height: number; dpr: number };
    readonly out: string;
    readonly name: string;
  },
): Promise<Compared> {
  return app.evaluate(async ({ nativeImage }, ask) => {
    const { writeFileSync } = process.getBuiltinModule("node:fs");
    const page = nativeImage.createFromPath(ask.look);
    const whole = nativeImage.createFromPath(ask.opened);
    const scale = ask.slot.dpr;
    const box = {
      x: Math.round(ask.slot.x * scale),
      y: Math.round(ask.slot.y * scale),
      width: Math.round(ask.slot.width * scale),
      height: Math.round(ask.slot.height * scale),
    };
    const preview = page.crop(box);
    const shrunk = whole.resize({ width: box.width, height: box.height, quality: "best" });
    const left = preview.toBitmap();
    const right = shrunk.toBitmap();
    const shrink = box.width / whole.getSize().width;
    const buttons = {
      width: Math.round(94 * ask.slot.dpr * shrink),
      height: Math.round(34 * ask.slot.dpr * shrink),
    };
    let total = 0;
    let over = 0;
    let counted = 0;

    for (let y = 0; y < box.height; y += 1) {
      for (let x = 0; x < box.width; x += 1) {
        if (x < buttons.width && y < buttons.height) continue;
        const at = (y * box.width + x) * 4;
        const most = Math.max(
          Math.abs((left[at] ?? 0) - (right[at] ?? 0)),
          Math.abs((left[at + 1] ?? 0) - (right[at + 1] ?? 0)),
          Math.abs((left[at + 2] ?? 0) - (right[at + 2] ?? 0)),
          Math.abs((left[at + 3] ?? 0) - (right[at + 3] ?? 0)),
        );

        total += most;
        counted += 1;
        if (most > 32) over += 1;
      }
    }
    const files = {
      preview: `${ask.out}/${ask.name}-preview.png`,
      opened: `${ask.out}/${ask.name}-opened-shrunk.png`,
      sideBySide: `${ask.out}/${ask.name}-side-by-side.png`,
    };
    const both = Buffer.alloc(box.width * 2 * box.height * 4);

    for (let y = 0; y < box.height; y += 1) {
      left.copy(both, y * box.width * 8, y * box.width * 4, (y + 1) * box.width * 4);
      right.copy(
        both,
        y * box.width * 8 + box.width * 4,
        y * box.width * 4,
        (y + 1) * box.width * 4,
      );
    }
    writeFileSync(files.preview, preview.toPNG());
    writeFileSync(files.opened, shrunk.toPNG());
    writeFileSync(
      files.sideBySide,
      nativeImage.createFromBitmap(both, { width: box.width * 2, height: box.height }).toPNG(),
    );

    return {
      meanDiff: Math.round((total / counted) * 100) / 100,
      overDiff: Math.round((over / counted) * 10_000) / 10_000,
      ...files,
    };
  }, input);
}

/**
 * A first run on a Mac Nyte has never run on: onboarding shows, walks to the look page, and for each
 * look the preview is compared with the app it opens into.
 */
export async function onboardingRuns(context: Context): Promise<OnboardingReport> {
  const userData = await scratchFolder("onboarding-");
  const app = await launch(context, "onboarding", { userData });
  const looks: OnboardingLook[] = [];

  try {
    const id = await waitFor(
      async () => (await records(app)).find((record) => record.prefix === "onboarding")?.id,
      "the onboarding window",
    );

    await waitFor(
      async () =>
        (await app.inPage<boolean>(id, `document.querySelector("[data-onboarding]") !== null`))
          ? true
          : undefined,
      "onboarding on a first run",
    );

    for (const [index, look] of LOOKS.entries()) {
      if (index > 0) {
        await app.inPage(id, "window.nyteShell.restartOnboarding()");
        await waitFor(
          async () =>
            (await app.inPage<boolean>(id, `document.querySelector("[data-onboarding]") !== null`))
              ? true
              : undefined,
          "onboarding after Restart Onboarding",
        );
      }
      const pages = await toLook(app, id, index === 0);
      await choose(app, id, look);
      const slot = await app.inPage<{
        x: number;
        y: number;
        width: number;
        height: number;
        dpr: number;
      }>(
        id,
        `(() => {
          const box = document.querySelector("[data-onboarding-preview]").getBoundingClientRect();
          return { x: box.x, y: box.y, width: box.width, height: box.height, dpr: devicePixelRatio };
        })()`,
      );
      const page = await capture(app, id, `onboarding-${look.name}-look`);

      if (!(await press(app, id, "Open Nyte"))) throw new Error("There is no Open Nyte");
      await waitFor(
        async () =>
          (await app.inPage<boolean>(id, `document.querySelector("[data-onboarding]") === null`))
            ? true
            : undefined,
        "the app after Open Nyte",
      );
      await sleep(SETTLE_MS);
      const opened = await capture(app, id, `onboarding-${look.name}-opened`);
      const compared = await compare(app, {
        look: page,
        opened,
        slot,
        out: context.options.out,
        name: `onboarding-${look.name}`,
      });

      looks.push({ name: look.name, pages, ...compared });
      console.log(`onboarding ${look.name}: ${JSON.stringify({ pages, ...compared })}`);
    }
  } finally {
    await app.close();
    await rm(userData, { recursive: true, force: true });
  }

  return { looks };
}

export function onboardingLines(report: OnboardingReport): string[] {
  return [
    "onboarding preview against the app it opens into (largest channel difference per pixel):",
    ...report.looks.map(
      (look) =>
        `  ${look.name.padEnd(14)} mean ${String(look.meanDiff)}, over 32 on ${String(Math.round(look.overDiff * 1000) / 10)}% of pixels; pages ${look.pages.join(" → ")}; ${look.sideBySide}`,
    ),
  ];
}
