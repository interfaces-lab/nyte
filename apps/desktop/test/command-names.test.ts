import type { MenuItemConstructorOptions } from "electron";
import { expect, test } from "vitest";
import { codeMenuTemplate } from "../src/main/code-menu.ts";
import { buildCommandSpecs } from "../src/renderer/code/app-commands.ts";

test("the command menu has every command of the menu bar, under the same name", () => {
  const sent: string[] = [];
  const bar = new Map<string, Set<string>>();
  const record = (command: string) => (): void => void sent.push(command);
  const read = (items: readonly MenuItemConstructorOptions[]): void => {
    for (const { label = "", click, submenu } of items) {
      if (Array.isArray(submenu)) read(submenu);
      if (click === undefined) continue;
      const press: (...args: never[]) => void = click;

      press();
      for (const command of sent.splice(0)) {
        bar.set(command, (bar.get(command) ?? new Set()).add(label));
      }
    }
  };

  read(
    codeMenuTemplate({
      platform: "darwin",
      name: "Nyte Code",
      command: (command) => void sent.push(command),
      newWindow: record("new-window"),
      openNyte: record("open-nyte"),
      openSettings: record("settings"),
      zoom: () => undefined,
    }),
  );
  const menu = new Map(
    buildCommandSpecs({
      hasHost: true,
      hasWindows: true,
      currentTab: { kind: "file", path: "a.ts" },
      changedPaths: new Set(),
      paneCount: 2,
      zoomed: false,
      sidebarOpen: true,
      chatOpen: false,
    }).map((spec) => [spec.command, spec.label]),
  );
  const named = [...bar].filter(
    ([command]) => !["toggle-sidebar", "toggle-chat", "command-menu"].includes(command),
  );

  expect(named.length).toBeGreaterThan(20);
  expect(named.map(([command, labels]) => [command, ...labels])).toEqual(
    named.map(([command]) => [command, menu.get(command)]),
  );
  expect(menu.get("close-window")).toBe("Close Window");
});
