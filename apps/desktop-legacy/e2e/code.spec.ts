import { existsSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test } from "./code.ts";
import { box, expectGrowth, expectIconsResolve, expectNoOverflow, expectTiles } from "./layout.ts";

test.use({
  project: {
    "README.md": "# A project for Nyte Code\n",
    "src/main.ts": "export const greeting = 'hello nyte';\n",
  },
});

function regions(page: Page) {
  const explorer = page.getByRole("complementary", { name: "Explorer" });

  return {
    shell: page.locator("body > div > div"),
    stage: explorer.locator(".."),
    explorer,
    main: page.getByRole("main"),
    pane: page.locator("[data-editor-pane]").first(),
    tabs: page.locator("[data-editor-tabs]").first(),
    card: page.locator("[data-editor-card]").first(),
    file: page.getByRole("tabpanel").first(),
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

  await page.getByText("src", { exact: true }).click();
  await page.getByText("main.ts").click();
  await expect(page.getByRole("tab", { name: "src/main.ts" })).toBeVisible();
  await expect(page.getByText("export const greeting = 'hello nyte';")).toBeVisible();

  await page.getByText("export const greeting = 'hello nyte';").click();
  await page.keyboard.press("End");
  await page.keyboard.type(" // edited");
  await expect(page.getByRole("tab", { name: "src/main.ts, unsaved changes" })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+s");
  await expect
    .poll(() => readFileSync(file, "utf8"))
    .toBe("export const greeting = 'hello nyte'; // edited\n");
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
  await expect(page.getByRole("tab", { name: "src/main.ts" })).toBeVisible();
});

test("with no file open, the Rex shell tiles the window and single-pane zoom/close are disabled", async ({
  code,
}) => {
  const { page } = code;
  const at = regions(page);

  await expect(page.getByText("README.md")).toBeVisible();
  await expect(page.getByRole("status")).toHaveText(/^Nyte server /u);

  await page.getByRole("button", { name: "More pane actions" }).click();
  await expect(page.getByRole("menuitem", { name: "Split Down" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Close Pane" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Split Down" })).toBeHidden();

  await expectTiles(at.stage, [at.explorer, at.main], "inline");
  await expectGrowth(page, code.resize, "height", -160, {
    grows: [at.explorer, at.main],
    fixed: [at.tabs],
  });
  await expectGrowth(page, code.resize, "width", -200, {
    grows: [at.main, at.tabs],
    fixed: [at.explorer],
  });
  await expectNoOverflow(page);
  await expectIconsResolve(page);
  await expect(page).toHaveScreenshot("empty.png");
});

test("with a file open, the Rex pane header keeps its height and the file takes the room", async ({
  code,
}) => {
  const { page } = code;
  const at = regions(page);

  await page.getByText("README.md").click();
  await expect(page.getByRole("tab", { name: "README.md" })).toBeVisible();
  await expect(page.getByText("# A project for Nyte Code")).toBeVisible();

  await expectTiles(at.pane, [at.tabs, at.card], "block");
  await expectGrowth(page, code.resize, "height", -160, {
    grows: [at.main, at.pane, at.card, at.file],
    fixed: [at.tabs],
  });
  await expectGrowth(page, code.resize, "width", -200, {
    grows: [at.main, at.pane, at.tabs, at.card, at.file],
    fixed: [at.explorer],
  });
  await expectNoOverflow(page);
  await expectIconsResolve(page);
  await expect(page).toHaveScreenshot("file.png");
});

test("splits right with a tight gap, searches files over the server, and quick-opens with cmd+p", async ({
  code,
}) => {
  const { page } = code;

  await expect(page.getByRole("status")).toHaveText(/^Nyte server /u);
  await page.getByText("README.md").click();
  await expect(page.getByText("# A project for Nyte Code")).toBeVisible();

  await page.getByRole("button", { name: "Split right" }).click();
  await expect(page.locator("[data-editor-pane]")).toHaveCount(2);

  const firstBox = await box(page.locator("[data-editor-pane]").nth(0));
  const secondBox = await box(page.locator("[data-editor-pane]").nth(1));

  expect(secondBox.left - firstBox.right).toBeCloseTo(4, 0);
  await page.getByRole("button", { name: "More pane actions" }).first().click();
  await expect(page.getByRole("menuitem", { name: "Zoom Pane" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Close Pane" })).toBeVisible();
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "project" }).click();
  await expect(page.getByRole("menuitem", { name: "Open Folder…" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("menuitem", { name: "Open Folder…" })).toBeHidden();

  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByRole("dialog", { name: "Command Menu" })).toBeVisible();
  await expect(page.getByRole("option", { name: /Open Folder/u })).toBeVisible();
  await expect(page.getByRole("option", { name: /Settings/u })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Command Menu" })).toBeHidden();

  await page.keyboard.press("ControlOrMeta+p");
  await expect(page.getByRole("dialog", { name: "Quick Open" })).toBeVisible();
  await page.getByRole("combobox", { name: "Open a file" }).fill("main");
  await page.keyboard.press("Enter");
  await expect(page.getByText("export const greeting = 'hello nyte';")).toBeVisible();

  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("searchbox", { name: "Search files" }).fill("hello nyte");
  await expect(page.getByText("1 result in 1 file")).toBeVisible();
  await expect(page.locator("mark", { hasText: "hello nyte" })).toBeVisible();

  await expectNoOverflow(page);
  await expectIconsResolve(page);
  await expect(page).toHaveScreenshot("split.png");

  await page.getByRole("button", { name: "More pane actions" }).last().click();
  await page.getByRole("menuitem", { name: "Close Pane" }).click();
  await expect(page.locator("[data-editor-pane]")).toHaveCount(1);
});
