import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./code.ts";
import { expectGrowth, expectIconsResolve, expectNoOverflow, expectTiles } from "./layout.ts";

test.use({
  project: {
    "README.md": "# A project for Nyte Code\n",
    "src/main.ts": "export {};\n",
  },
});

function regions(page: Page) {
  const explorer = page.getByRole("complementary", { name: "Explorer" });

  return {
    shell: page.locator("body > div > div"),
    titlebar: page.getByRole("banner"),
    stage: explorer.locator(".."),
    explorer,
    card: page.getByRole("main"),
    tabs: page.locator("[data-editor-tabs]"),
    file: page.getByRole("tabpanel"),
    status: page.getByRole("status"),
  };
}

test("a Code window starts the server, connects and lists its folder's files", async ({ code }) => {
  const { page } = code;

  await expect(page.getByRole("status")).toHaveText(/^Nyte server /u);
  await expect(page.getByText("README.md")).toBeVisible();
  await expect(page.getByText("src", { exact: true })).toBeVisible();
  expect(await page.title()).toBe("Nyte Code — project");
});

test("a file opens in a tab, saves with cmd+s, follows the disk, and survives being deleted", async ({
  code,
}) => {
  const { page } = code;
  const file = join(code.folder, "src", "main.ts");

  await page.getByText("main.ts").click();
  await expect(page.getByRole("tab", { name: "src/main.ts" })).toBeVisible();
  await expect(page.getByText("export {};")).toBeVisible();

  await page.getByText("export {};").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" // edited");
  await expect(page.getByRole("tab", { name: "src/main.ts, unsaved changes" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => readFileSync(file, "utf8")).toBe("export {}; // edited\n");
  await expect(page.getByRole("tab", { name: "src/main.ts" })).toBeVisible();

  writeFileSync(file, "export const fromDisk = 1;\n");
  await expect(page.getByText("export const fromDisk = 1;")).toBeVisible();

  unlinkSync(file);
  await expect(
    page.getByRole("tab", { name: "src/main.ts, deleted, unsaved changes" }),
  ).toBeVisible();
  await expect(page.getByText("export const fromDisk = 1;")).toBeVisible();
  await expect(page.getByRole("alert")).toHaveCount(0);

  await page.getByText("export const fromDisk = 1;").click();
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(() => existsSync(file) && readFileSync(file, "utf8"))
    .toBe("export const fromDisk = 1;\n");
});

test("with no file open, the window's regions tile it and the card takes the room", async ({
  code,
}) => {
  const { page } = code;
  const at = regions(page);

  await expect(page.getByText("README.md")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText(/^Nyte server /u);

  await expectTiles(at.shell, [at.titlebar, at.stage], "block");
  await expectTiles(at.stage, [at.explorer, at.card], "inline");
  await expectGrowth(page, code.resize, "height", -160, {
    grows: [at.explorer, at.card],
    fixed: [at.titlebar, at.status],
  });
  await expectGrowth(page, code.resize, "width", -200, {
    grows: [at.card, at.titlebar],
    fixed: [at.explorer],
  });
  await expectNoOverflow(page);
  await expectIconsResolve(page);
  await expect(page).toHaveScreenshot("empty.png");
});

test("with a file open, the tabs keep their height and the file takes the room", async ({
  code,
}) => {
  const { page } = code;
  const at = regions(page);

  await page.getByText("README.md").click();
  await expect(page.getByRole("tab", { name: "README.md" })).toBeVisible();
  await expect(page.getByText("# A project for Nyte Code")).toBeVisible();

  await expectTiles(at.card, [at.tabs, at.file, at.status], "block");
  await expectGrowth(page, code.resize, "height", -160, {
    grows: [at.card, at.file],
    fixed: [at.titlebar, at.tabs, at.status],
  });
  await expectGrowth(page, code.resize, "width", -200, {
    grows: [at.card, at.tabs, at.file],
    fixed: [at.explorer],
  });
  await expectNoOverflow(page);
  await expectIconsResolve(page);
  await expect(page.getByRole("main")).toMatchAriaSnapshot(`
    - tablist "Open files":
      - tab "README.md" [selected]
      - button "Close README.md"
    - tabpanel "README.md"
    - status
  `);
  await expect(page).toHaveScreenshot("file.png");
});
