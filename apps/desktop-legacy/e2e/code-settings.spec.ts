import { readFileSync, writeFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./code.ts";
import { expectIconsResolve, expectNoOverflow, expectTiles } from "./layout.ts";

test.use({
  project: {
    "README.md": "# A project for Nyte Code\n",
    "go.mod": "module example.com/demo\n\ngo 1.22\n",
    "main.go": "package main\n\nfunc main() {}\n",
  },
});

function stored(path: string): unknown {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return {};
  }
}

async function openSettings(page: Page): Promise<void> {
  await expect(page.getByRole("status")).toHaveText(/^Nyte server /u);
  await page.keyboard.press("ControlOrMeta+Comma");
  await expect(page.getByRole("navigation", { name: "Settings" })).toBeVisible();
}

async function category(page: Page, title: string): Promise<void> {
  await page.getByRole("navigation", { name: "Settings" }).getByText(title, { exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: title })).toBeVisible();
}

function codeLine(page: Page, text: string) {
  return page.getByText(text, { exact: true });
}

async function codeFont(page: Page, text: string) {
  return codeLine(page, text).evaluate((element) => {
    const style = getComputedStyle(element);

    return { family: style.fontFamily, size: style.fontSize };
  });
}

test("cmd+, opens settings in place of the explorer and the files, and Back returns to them", async ({
  code,
}) => {
  const { page } = code;

  await openSettings(page);
  await expect(page.getByRole("complementary", { name: "Settings" })).toBeVisible();
  await expect(page.getByRole("heading", { level: 1, name: "Editor" })).toBeVisible();
  await expect(page.getByText("README.md")).toBeHidden();

  await page.getByText("Back", { exact: true }).click();
  await expect(page.getByRole("complementary", { name: "Explorer" })).toBeVisible();
  await expect(page.getByText("README.md")).toBeVisible();
});

test("search finds settings by their words and says where each one lives", async ({ code }) => {
  const { page } = code;

  await openSettings(page);
  await page.getByRole("searchbox", { name: "Search Settings" }).fill("mono");
  await expect(page.getByRole("heading", { level: 1, name: "Search Results" })).toBeVisible();
  await expect(page.getByText("In Settings > Editor > Typography.")).toBeVisible();
  await expect(page.getByText("Code font", { exact: true })).toBeVisible();
  await expect(page.getByText("Theme", { exact: true })).toBeHidden();

  await page.getByRole("searchbox", { name: "Search Settings" }).fill("socket");
  await expect(page.getByText("No setting matches “socket”.")).toBeVisible();
});

test("the code font and its size follow the device file, written here or anywhere else", async ({
  code,
}) => {
  const { page } = code;

  await page.getByText("main.go").click();
  await expect(codeLine(page, "package main")).toBeVisible();
  expect((await codeFont(page, "package main")).size).toBe("12px");

  await openSettings(page);
  const size = page.getByRole("textbox", { name: "Font size" });

  await size.fill("15");
  await size.press("Tab");
  await expect.poll(() => stored(code.settings)).toEqual({ codeFontSize: 15 });

  await page.getByText("Back", { exact: true }).click();
  await expect.poll(async () => (await codeFont(page, "package main")).size).toBe("15px");

  writeFileSync(
    code.settings,
    JSON.stringify({ codeFontSize: 13, codeFont: "local:Courier New" }),
  );
  await expect
    .poll(() => codeFont(page, "package main"))
    .toEqual({ family: expect.stringContaining("Courier New"), size: "13px" });
});

test("the theme, line numbers and word wrap are this Mac's", async ({ code }) => {
  const { page } = code;

  await openSettings(page);
  await category(page, "Interface");
  await page.getByRole("combobox", { name: "Theme" }).click();
  await page.getByRole("option", { name: "Dark" }).click();
  await expect(page.locator("html")).toHaveAttribute("data-display-mode", "dark");

  await category(page, "Editor");
  await page.getByRole("switch", { name: "Line numbers" }).click();
  await expect.poll(() => stored(code.settings)).toEqual({ theme: "dark", fileLineNumbers: false });
});

test("the server's settings are drawn from its API", async ({ code }) => {
  const { page } = code;

  await page.getByText("main.go").click();
  await expect(codeLine(page, "package main")).toBeVisible();
  await openSettings(page);

  await expect(page.getByText("For main.go.", { exact: false })).toBeVisible();
  await expect(page.getByText("gopls", { exact: true })).toBeVisible();
  await expect(page.getByText(/^(Starting|Ready|Failed|Not installed)$/u)).toBeVisible();

  await category(page, "Server");
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(page.getByText(/^dev \(/u)).toBeVisible();
  await expect(page.getByText("Off", { exact: true })).toBeVisible();
  await expect(page.getByRole("switch", { name: "Serve over Tailscale" })).not.toBeChecked();

  await category(page, "Developer");
  await expect(page.getByText("Same API as this app")).toBeHidden();
  await page.getByRole("switch", { name: "Developer Mode" }).click();
  await expect(page.getByText("Same API as this app")).toBeVisible();
});

test("open settings tile the window like the files do", async ({ code }) => {
  const { page } = code;

  await openSettings(page);
  const sidebar = page.getByRole("complementary", { name: "Settings" });
  const stage = sidebar.locator("..");

  await expectTiles(stage, [sidebar, page.getByRole("main")], "inline");
  await expectNoOverflow(page);
  await expectIconsResolve(page);
  await expect(page).toHaveScreenshot("settings-editor.png");
});
