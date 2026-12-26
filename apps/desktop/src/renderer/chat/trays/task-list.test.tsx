// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import type { ReactElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { useStopTasks } from "./task-list.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

test("a refused stop ends its own row's wait and leaves the others waiting", async () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const second = Promise.withResolvers<void>();
  const held: { stop?: ReturnType<typeof useStopTasks<string>> } = {};
  function Tray(): ReactElement {
    const stop = useStopTasks((id: string) =>
      id === "a" ? Promise.reject(new Error("refused")) : second.promise,
    );
    held.stop = stop;

    return <p>{`${[...stop.stopping].join(",")} ${String(stop.failed)}`}</p>;
  }
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  act(() => root.render(<Tray />));

  await act(async () => held.stop?.run(["a", "b"]));
  expect(host.textContent).toBe("b false");

  await act(async () => second.resolve());
  expect(host.textContent).toBe(" true");
  act(() => root.unmount());
});
