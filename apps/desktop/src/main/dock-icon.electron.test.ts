import { app, nativeImage, systemPreferences } from "electron";
import { afterEach, expect, test, vi } from "vitest";
import { resetElectron } from "../../test/fake-electron.ts";
import type { ShellDockIcon } from "../shared/bridge-contract.ts";
import { followDockIcon } from "./dock-icon.ts";
import { generalSettingsStore } from "./general-settings.ts";

afterEach(() => {
  resetElectron();
});

function opened(dockIcon: ShellDockIcon | undefined, style: string) {
  const mac = { style, heard: (): void => undefined };
  const shown: (string | null)[] = [];

  Object.assign(app, {
    isPackaged: true,
    dock: {
      setIcon: (image: { readonly path: string } | null) =>
        shown.push(image === null ? "macOS" : image.path.includes("icon-day") ? "day" : "night"),
    },
  });
  Object.assign(process, { resourcesPath: "/resources" });
  Object.assign(nativeImage, { createFromPath: (path: string) => ({ path }) });
  Object.assign(systemPreferences, {
    getUserDefault: () => mac.style,
    subscribeNotification: (_name: string, heard: () => void) => {
      mac.heard = heard;

      return 1;
    },
  });
  const general = generalSettingsStore(
    "/general.json",
    () => JSON.stringify({ openIn: "nyte", startWith: "nyte", dockIcon }),
    vi.fn(async () => undefined),
  );

  followDockIcon(general);

  return {
    shown,
    general,
    turn: (next: string) => {
      mac.style = next;
      mac.heard();
    },
  };
}

test("System follows macOS between light and dark", () => {
  const { shown, turn } = opened(undefined, "");

  turn("Dark");
  turn("");
  expect(shown).toEqual(["macOS", "night", "macOS"]);
});

test("Day and Night stay as chosen, and a change shows at once", async () => {
  const { shown, general, turn } = opened("night", "");

  turn("Dark");
  await general.set({ dockIcon: "day" });
  await general.set({ dockIcon: "system" });
  expect(shown).toEqual(["night", "night", "day", "night"]);
});
