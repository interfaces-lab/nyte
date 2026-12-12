// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, test } from "vitest";
import { SidebarRail } from "./rail.tsx";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined;
}

test("a hidden sidebar floats in when the pointer reaches the leading edge", () => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  act(() =>
    root.render(
      <SidebarRail open={false} width={256}>
        {null}
      </SidebarRail>,
    ),
  );
  const rail = document.querySelector("aside");
  const pointerAt = (clientX: number): void =>
    act(() => {
      window.dispatchEvent(new PointerEvent("pointermove", { clientX }));
    });

  pointerAt(400);
  expect(rail?.dataset.state).toBe("hidden");
  pointerAt(2);
  expect(rail?.dataset.state).toBe("floating");
  act(() => root.unmount());
});
