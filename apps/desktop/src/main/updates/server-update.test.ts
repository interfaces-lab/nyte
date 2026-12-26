import { expect, test, vi } from "vitest";
import type { ShellServerUpdate } from "../../shared/bridge-contract.ts";
import { serverUpdate } from "./server-update.ts";

const OLD = { version: "1.2.3", build: "old" };

const mayLose = async (): Promise<boolean> => false;

function updating(restart = vi.fn(async () => true)) {
  const seen: ShellServerUpdate["kind"][] = [];
  const update = serverUpdate({ restart, changed: ({ kind }) => seen.push(kind) });

  return { seen, restart, update };
}

test("an older server is reported and never restarted on its own", async () => {
  vi.useFakeTimers();

  try {
    const { seen, restart, update } = updating();

    update.found(OLD, "1.2.4");
    update.seen("old");
    update.seen(undefined);
    await vi.advanceTimersByTimeAsync(24 * 60 * 60_000);
    expect(seen).toEqual(["available"]);
    expect(restart).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});

test("a newer server is left alone", () => {
  const { seen, update } = updating();

  update.found({ version: "1.3.0", build: "newer" }, "1.2.4");
  expect(seen).toEqual([]);
});

test("a server something else replaced has no update waiting", () => {
  const { seen, update } = updating();

  update.found(OLD, "1.2.4");
  update.seen("another");
  expect(seen).toEqual(["available", "current"]);
});

test("a restart says so while it runs, and one that fails leaves the update available", async () => {
  const restart = vi
    .fn(async () => true)
    .mockRejectedValueOnce(new Error("Couldn't start"))
    .mockResolvedValueOnce(false);
  const { seen, update } = updating(restart);

  update.found(OLD, "1.2.4");
  await expect(update.restart(mayLose)).rejects.toThrow("Couldn't start");
  await update.restart(mayLose);
  expect(seen, "the owner kept the old server").toEqual([
    "available",
    "restarting",
    "available",
    "restarting",
    "available",
  ]);
  await update.restart(mayLose);
  expect(seen.slice(-2)).toEqual(["restarting", "current"]);
});
