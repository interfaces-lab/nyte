// oxlint-disable-next-line nyte-code/no-comments -- vitest reads the test environment from this pragma
// @vitest-environment happy-dom
import { act, StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import { settle } from "../../../test/settle.ts";
import { MarkupDragOut } from "./markup-drag-out.tsx";
import { wholeImage } from "./markup-geometry.ts";

test("the drag-out tile hears its image's outcome when its effects run twice", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "DOMMatrix",
    class {
      multiply(): this {
        return this;
      }

      translate(): this {
        return this;
      }

      rotate(): this {
        return this;
      }

      scale(): this {
        return this;
      }
    },
  );
  const size = { width: 100, height: 80 };
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);

  act(() =>
    root.render(
      <StrictMode>
        <MarkupDragOut
          image={document.createElement("img")}
          size={size}
          edit={wholeImage(size)}
          marks={[]}
          tone="light"
          name="shot.png"
          onAway={() => undefined}
          onDroppedInChat={() => undefined}
        />
      </StrictMode>,
    ),
  );
  act(() => {
    host.querySelector("button")?.dispatchEvent(new Event("dragstart", { bubbles: true }));
  });
  await settle();
  expect(host.querySelector('[role="status"]')?.textContent).toContain("could not be prepared");
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});
