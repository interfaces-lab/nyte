import { expect, test } from "vitest";
import { GENERAL_DEFAULTS, generalSettingsStore, startWindow } from "./general-settings.ts";
import type { ShellGeneralSettings } from "../shared/bridge-contract.ts";

test("a change tells every listener at once and is written whole, after the one before it", async () => {
  const writes: string[] = [];
  let release = (): void => undefined;
  const first = new Promise<void>((resolve) => {
    release = resolve;
  });
  const store = generalSettingsStore(
    "/userData/general.json",
    () => JSON.stringify({ openIn: "nyte", startWith: "nyte", codeFolder: "/work/app" }),
    async (_path, text) => {
      if (writes.length === 0) await first;
      writes.push(text);
    },
  );
  const heard: ShellGeneralSettings[] = [];
  const stop = store.subscribe((settings) => heard.push(settings));

  const opening = store.set({ openIn: "code" });
  const starting = store.set({ startWith: "code" });

  expect(heard).toEqual([
    {
      openIn: "code",
      startWith: "nyte",
      installUpdates: true,
      dockIcon: "system",
      onboarded: true,
    },
    {
      openIn: "code",
      startWith: "code",
      installUpdates: true,
      dockIcon: "system",
      onboarded: true,
    },
  ]);
  expect(store.get()).toEqual({
    openIn: "code",
    startWith: "code",
    installUpdates: true,
    dockIcon: "system",
    onboarded: true,
  });
  release();
  await Promise.all([opening, starting]);
  expect(writes.map((text) => JSON.parse(text))).toEqual([
    { openIn: "code", startWith: "nyte", codeFolder: "/work/app" },
    { openIn: "code", startWith: "code", codeFolder: "/work/app" },
  ]);

  stop();
  await store.set({ openIn: "nyte" });
  expect(heard).toHaveLength(2);
});

test("updates install on their own until the owner turns that off, and the choice is kept", async () => {
  const writes: string[] = [];
  const store = generalSettingsStore(
    "/userData/general.json",
    () => JSON.stringify({ openIn: "nyte", startWith: "code" }),
    async (_path, text) => {
      writes.push(text);
    },
  );

  expect(store.get().installUpdates).toBe(true);
  await store.set({ installUpdates: false });
  const reopened = generalSettingsStore("/userData/general.json", () => writes[0] ?? "");

  expect(reopened.get()).toEqual({
    openIn: "nyte",
    startWith: "code",
    installUpdates: false,
    dockIcon: "system",
    onboarded: true,
  });
});

test("the Code folder is kept only when it changes, and isn't a setting windows see", async () => {
  const writes: string[] = [];
  const written = Promise.withResolvers<void>();
  const store = generalSettingsStore(
    "/userData/general.json",
    () => {
      throw new Error("ENOENT");
    },
    async (_path, text) => {
      writes.push(text);
      written.resolve();
    },
  );

  store.keepCodeFolder("/work/app");
  store.keepCodeFolder("/work/app");
  await written.promise;

  expect(store.codeFolder()).toBe("/work/app");
  expect(store.get()).toEqual({ ...GENERAL_DEFAULTS, onboarded: true });
  expect(writes).toHaveLength(1);
});

test("onboarding is owed on a first run until it finishes, and settings from before it count as done", async () => {
  const writes: string[] = [];
  const write = async (_path: string, text: string): Promise<void> => {
    writes.push(text);
  };
  const missing = (): string => {
    throw new Error("ENOENT");
  };
  const fresh = generalSettingsStore("/userData/general.json", missing, write, true);

  expect(fresh.get().onboarded).toBe(false);
  await Promise.resolve();
  expect(JSON.parse(writes.at(-1) ?? "{}")).toMatchObject({ onboarded: false });

  const quitHalfway = generalSettingsStore(
    "/userData/general.json",
    () => writes.at(-1) ?? "",
    write,
  );

  expect(quitHalfway.get().onboarded).toBe(false);
  await quitHalfway.set({ onboarded: true });
  expect(
    generalSettingsStore("/userData/general.json", () => writes.at(-1) ?? "", write, true).get()
      .onboarded,
  ).toBe(true);
  expect(
    generalSettingsStore(
      "/userData/general.json",
      () => JSON.stringify({ openIn: "nyte", startWith: "nyte" }),
      write,
    ).get().onboarded,
  ).toBe(true);
  expect(generalSettingsStore("/userData/general.json", missing, write).get().onboarded).toBe(true);
});

test.each([
  {
    name: "Nyte Code opens on the folder it last had",
    startWith: "code",
    folder: "/work/app",
    window: { kind: "code", folder: "/work/app" },
  },
  {
    name: "with no folder kept, Nyte opens",
    startWith: "code",
    folder: undefined,
    window: { kind: "nyte" },
  },
  {
    name: "with the folder gone, Nyte opens",
    startWith: "code",
    folder: "/gone",
    window: { kind: "nyte" },
  },
  {
    name: "Nyte opens when chosen",
    startWith: "nyte",
    folder: "/work/app",
    window: { kind: "nyte" },
  },
] as const)("$name", ({ startWith, folder, window }) => {
  expect(
    startWindow({ openIn: "nyte", startWith }, folder, (path) => path === "/work/app"),
  ).toEqual(window);
});
