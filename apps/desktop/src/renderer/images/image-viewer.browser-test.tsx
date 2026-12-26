import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { TooltipProvider } from "@nyte-ai/ui/tooltip";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";
import { ImageViewer } from "./image-viewer.tsx";

declare global {
  interface Window {
    readonly rendererKey: (payload: string) => void;
  }
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

async function until<Value>(read: () => Value | undefined | null | false, what: string) {
  for (let turn = 0; turn < 400; turn += 1) {
    const value = read();

    if (value !== undefined && value !== null && value !== false) return value;
    await wait(10);
  }

  throw new Error(`Timed out waiting for ${what}: ${document.body.innerText.slice(0, 300)}`);
}

const labelled = (name: string): HTMLElement | undefined =>
  [...document.querySelectorAll<HTMLElement>("button")].find((button) =>
    button.getAttribute("aria-label")?.startsWith(name),
  );

function shot(): string {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d");

  canvas.width = 800;
  canvas.height = 500;
  if (context === null) throw new Error("no canvas");
  context.fillStyle = "#88aacc";
  context.fillRect(0, 0, 800, 500);

  return canvas.toDataURL();
}

const FOUR = { key: "4", code: "Digit4", keyCode: 52, text: "4" };

const ENTER = { key: "Enter", code: "Enter", keyCode: 13, text: "\r" };

const pressKey = (key: typeof FOUR): Promise<void> =>
  new Promise((resolve) => {
    document.addEventListener("renderer-key-pressed", () => resolve(), { once: true });
    window.rendererKey(JSON.stringify(key));
  });

export async function run(): Promise<string> {
  applyDisplayMode("light");
  const host = document.createElement("div");
  const src = shot();

  host.style.cssText = "position:fixed;inset:0";
  document.body.append(host);
  createRoot(host).render(
    <TooltipProvider>
      <ImageViewer src={src} name="shot.png">
        <img src={src} alt="" width={80} />
      </ImageViewer>
    </TooltipProvider>,
  );
  (await until(() => labelled("Preview shot.png"), "the thumbnail")).click();
  (await until(() => labelled("Markup"), "the viewer")).click();
  const stage = await until(
    () => document.querySelector<SVGSVGElement>("[data-image-markup]"),
    "the stage",
  );
  const aspect = await until(
    () => document.querySelector<HTMLElement>('[aria-label="Aspect Ratio"]'),
    "the aspect",
  );
  const reset = await until(() => labelled("Reset Crop"), "Reset Crop");
  const undo = await until(() => labelled("Undo"), "Undo");
  const cropped = (): boolean => !reset.matches(":disabled, [aria-disabled=true]");

  await wait(600);
  aspect.focus();
  await pressKey(ENTER);
  await until(() => document.querySelector('[role="option"]'), "the aspects");
  await wait(200);
  await pressKey(ENTER);
  await until(() => document.activeElement === aspect, "the closed select to have the keyboard");
  await wait(600);
  await pressKey(FOUR);
  await wait(100);
  const shortcut = {
    ink: labelled("Ink and Size")?.getAttribute("aria-label"),
    aspect: aspect.textContent,
    cropped: cropped(),
  };

  const box = stage.getBoundingClientRect();

  stage.dispatchEvent(
    new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -40,
      clientX: box.left + box.width / 2,
      clientY: box.top + box.height / 2,
    }),
  );
  await wait(60);
  const zoomed = cropped();

  undo.click();
  await wait(700);
  const wheel = { zoomed, undone: !cropped() };

  stage.setPointerCapture = () => undefined;
  const corner = (): Element => {
    const found = [...stage.querySelectorAll('rect[style*="cursor"]')][0];

    if (found === undefined) throw new Error("no crop handle");

    return found;
  };
  const point = (target: Element, type: string, x: number, y: number): void => {
    target.dispatchEvent(
      new PointerEvent(type, {
        bubbles: true,
        button: 0,
        clientX: x,
        clientY: y,
        isPrimary: true,
        pointerId: 1,
        pointerType: "mouse",
      }),
    );
  };
  const middle = () => {
    const { x, y, width, height } = corner().getBoundingClientRect();

    return { x: x + width / 2, y: y + height / 2 };
  };
  const start = middle();

  point(corner(), "pointerdown", start.x, start.y);
  await wait(20);
  point(stage, "pointermove", start.x + 120, start.y + 80);
  await wait(20);
  point(stage, "pointerup", start.x + 120, start.y + 80);
  await wait(60);
  const again = middle();

  point(corner(), "pointerdown", again.x, again.y);
  await wait(20);
  const held = middle();

  await wait(500);
  const later = middle();

  point(stage, "pointerup", again.x, again.y);

  return JSON.stringify({
    shortcut,
    wheel,
    frozen: Math.hypot(later.x - held.x, later.y - held.y) < 1,
  });
}
