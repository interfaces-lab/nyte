import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import process from "node:process";
import { _electron, expect, test as base } from "@playwright/test";
import type { ElectronApplication, Page } from "@playwright/test";
import type { Resize } from "./layout.ts";

const MAIN = resolve(import.meta.dirname, "../out-code/main/code.js");

/** The size every chapter starts a Code window at, so layouts and screenshots compare. */
export const WINDOW = { width: 1280, height: 800 } as const;

/** A running Nyte Code window on a project folder of its own. */
export interface CodeWindow {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly folder: string;
  /** The device settings file this window reads and writes, in place of the real one. */
  readonly settings: string;
  readonly resize: Resize;
}

interface Options {
  readonly project: Readonly<Record<string, string>>;
}

interface WorkerOptions {
  readonly nyte: string;
  readonly home: string;
}

/** Chapters use this `test`: `code` launches Nyte Code on `project`'s files against the `nyte` server, in a home kept for the worker, and fails the test on any page error or console error. */
export const test = base.extend<Options & { code: CodeWindow }, WorkerOptions>({
  project: [{ "README.md": "# A project for Nyte Code\n" }, { option: true }],
  nyte: [resolve(import.meta.dirname, "../../../server/nyte"), { option: true, scope: "worker" }],
  home: [
    async ({ nyte }, provide) => {
      if (!existsSync(MAIN)) {
        throw new Error("out-code is missing. Run pnpm build:code first.");
      }
      if (!existsSync(nyte)) {
        throw new Error(`${nyte} is missing. Run pnpm build:server first.`);
      }
      const home = mkdtempSync("/tmp/nyte-code-home-");

      await provide(home);
      execFileSync(nyte, ["server", "stop", "--home", home]);
      rmSync(home, { recursive: true, force: true });
    },
    { scope: "worker" },
  ],
  code: async ({ nyte, home, project }, provide) => {
    const scratch = mkdtempSync("/tmp/nyte-code-");
    const folder = join(scratch, "project");
    const settings = join(scratch, "settings.json");

    for (const [path, text] of Object.entries(project)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true });
      writeFileSync(join(folder, path), text);
    }

    const app = await _electron.launch({
      args: [MAIN, `--folder=${folder}`],
      env: {
        ...Object.fromEntries(
          Object.entries(process.env).filter(([name]) => name !== "ELECTRON_RUN_AS_NODE"),
        ),
        NYTE_HOME: home,
        NYTE_EXECUTABLE: nyte,
        NYTE_SETTINGS: settings,
      },
    });
    const errors: string[] = [];

    try {
      const page = await app.firstWindow();

      page.on("pageerror", (error) => errors.push(error.message));
      page.on("console", (message) => {
        if (message.type() === "error") errors.push(message.text());
      });
      await appearance(page);

      const resize: Resize = async (size) => {
        await (
          await app.browserWindow(page)
        ).evaluate((window, next) => window.setContentSize(next.width, next.height), size);
        await expect
          .poll(() => page.evaluate(() => [innerWidth, innerHeight]))
          .toEqual([size.width, size.height]);
      };

      await resize(WINDOW);
      await provide({ app, page, folder, settings, resize });
    } finally {
      await app.close();
      rmSync(scratch, { recursive: true, force: true });
    }

    expect(errors, "page and console errors").toEqual([]);
  },
});

async function appearance(page: Page): Promise<void> {
  const session = await page.context().newCDPSession(page);

  await session.send("Emulation.setEmulatedMedia", {
    features: [
      { name: "prefers-color-scheme", value: "light" },
      { name: "prefers-reduced-transparency", value: "reduce" },
      { name: "prefers-reduced-motion", value: "reduce" },
    ],
  });
}

export { expect };
