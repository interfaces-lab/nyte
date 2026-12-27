import type { ConnectionState } from "@nyte-ai/sdk/connect";
import { ServerError } from "@nyte-ai/sdk/server";
import { toast } from "@nyte-ai/ui/toast";
import { afterEach, expect, test, vi } from "vitest";
import { documentRequests } from "./document-handle.ts";

afterEach(() => {
  vi.restoreAllMocks();
});

function requests(save: () => Promise<void>, kind: "open" | "away" = "open") {
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- only the kind of the state is read
  const state = { kind } as ConnectionState;

  return documentRequests({
    connection: { state: { get: () => state, subscribe: () => () => undefined } },
    path: "src/a.ts",
    session: { discard: save, mergeFile: save },
    save,
  });
}

test("a save that fails says why, and can be tried again", async () => {
  const add = vi.spyOn(toast, "add");
  const save = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new ServerError("bad_request", "src/a.ts: permission denied"))
    .mockResolvedValue(undefined);

  await requests(save).save();
  const said = add.mock.lastCall?.[0];

  expect(said).toMatchObject({
    type: "error",
    title: "Couldn’t save a.ts",
    description: "src/a.ts: permission denied",
  });
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the handler reads no event
  said?.actionProps?.onClick?.({} as never);
  expect(save).toHaveBeenCalledTimes(2);
  expect(add).toHaveBeenCalledTimes(1);
});

test("an auto save that keeps failing says why once, until a save goes through", async () => {
  const add = vi.spyOn(toast, "add");
  const save = vi
    .fn<() => Promise<void>>()
    .mockRejectedValueOnce(new ServerError("bad_request", "src/a.ts: permission denied"))
    .mockRejectedValueOnce(new ServerError("bad_request", "src/a.ts: permission denied"))
    .mockResolvedValueOnce(undefined)
    .mockRejectedValue(new ServerError("bad_request", "src/a.ts: permission denied"));
  const asked = requests(save);

  for (let time = 0; time < 4; time += 1) await asked.autoSave();

  expect(add.mock.calls.map(([said]) => [said.type, said.title])).toEqual([
    ["error", "Couldn’t save a.ts"],
    ["error", "Couldn’t save a.ts"],
  ]);
});

test("an answer to a conflict says that it waits while the server is away", async () => {
  const add = vi.spyOn(toast, "add");

  await requests(() => Promise.reject(new Error("Couldn't reach it.")), "away").merge();

  expect(add.mock.calls.map(([said]) => [said.type, said.title])).toEqual([
    ["loading", "Waiting for the Nyte server"],
    ["error", "Couldn’t merge a.ts"],
  ]);
});

test("a save refused for a conflict is left to the conflict's own banner", async () => {
  const add = vi.spyOn(toast, "add");

  await requests(() => Promise.reject(new ServerError("conflict", "a.ts changed"))).save();

  expect(add).not.toHaveBeenCalled();
});

test("an auto save that fails after a merge closed the first failure says so again", async () => {
  const add = vi.spyOn(toast, "add").mockReturnValue("");
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- only the kind of the state is read
  const state = { kind: "open" } as ConnectionState;
  const asked = documentRequests({
    connection: { state: { get: () => state, subscribe: () => () => undefined } },
    path: "src/a.ts",
    session: { discard: () => Promise.resolve(), mergeFile: () => Promise.resolve() },
    save: () => Promise.reject(new ServerError("bad_request", "src/a.ts: permission denied")),
  });

  await asked.autoSave();
  await asked.merge();
  await asked.autoSave();

  expect(add).toHaveBeenCalledTimes(2);
});
