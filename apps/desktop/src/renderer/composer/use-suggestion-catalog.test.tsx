// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import type { Connection } from "@nyte-ai/sdk/connect";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useSuggestionCatalog } from "./use-suggestion-catalog.ts";
import type { ComposerSuggestionCatalog } from "./use-suggestions.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

test("a command registered while connected is listed once the menu asks again, and after a reconnect", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const names = ["compact"];
  const heard = new Set<() => void>();
  let kind = "open";
  const stub = {
    call: async () => ({ commands: names.map((name) => ({ name, description: "", source: "" })) }),
    state: {
      get: () => ({ kind }),
      subscribe: (listener: () => void) => {
        heard.add(listener);

        return () => heard.delete(listener);
      },
    },
  };
  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- The hook uses nothing else of the connection.
  const connection = stub as unknown as Connection;
  let shown: ComposerSuggestionCatalog = { status: "loading" };

  function Probe(): null {
    shown = useSuggestionCatalog(connection, {
      status: "ready",
      data: { trusted: true, context_files: [], skills: [] },
    });

    return null;
  }
  const listed = (): readonly string[] =>
    shown.status === "ready" ? shown.data.commands.map(({ name }) => name) : [];
  const root = createRoot(document.createElement("div"));

  await act(async () => root.render(<Probe />));
  expect(listed()).toEqual(["compact"]);

  names.push("deploy");
  await act(async () => shown.load?.());
  expect(listed()).toEqual(["compact", "deploy"]);

  names.push("release");
  for (const next of ["away", "open"]) {
    kind = next;
    await act(async () => {
      for (const listener of heard) listener();
    });
  }
  expect(listed()).toEqual(["compact", "deploy", "release"]);
  act(() => root.unmount());
});
