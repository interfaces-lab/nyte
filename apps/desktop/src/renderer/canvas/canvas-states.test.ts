import type { Connection } from "@nyte-ai/sdk/connect";
import { toast } from "@nyte-ai/ui/toast";
import { afterEach, expect, test, vi } from "vitest";
import { readCanvas, saveCanvas } from "./canvas-states.ts";

afterEach(() => vi.restoreAllMocks());

const SHOWN = { chat: "chat_1", canvas: "cv_1", version: 1 };

test("two places that set different values of one canvas save both, and a refused save says so", async () => {
  const told = Promise.withResolvers<unknown>();
  vi.spyOn(toast, "add").mockImplementation((options) => {
    told.resolve(options);

    return "canvas-state";
  });
  const saved: unknown[] = [];
  let refuse = false;
  const stub = {
    call: (method: string, params: { readonly state?: unknown }) => {
      if (method === "canvas.read") return Promise.resolve({ ...SHOWN, state: { a: 1, b: 1 } });
      saved.push(params.state);

      return refuse ? Promise.reject(new Error("disk full")) : Promise.resolve({});
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- the two canvas calls are all it takes
  const connection = stub as unknown as Connection;

  await readCanvas(connection, SHOWN);
  await readCanvas(connection, SHOWN);
  saveCanvas(connection, SHOWN, { a: 5 });
  saveCanvas(connection, SHOWN, { b: 7 });

  expect(saved).toEqual([
    { a: 5, b: 1 },
    { a: 5, b: 7 },
  ]);

  refuse = true;
  saveCanvas(connection, SHOWN, { a: 6 });
  expect(await told.promise).toMatchObject({ type: "error", description: "disk full" });
});
