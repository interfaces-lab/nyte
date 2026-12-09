import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";
import "../src/theme/tokens.stylex.ts";

function check(condition: boolean, message: string): void {
  if (!condition) throw new Error(message);
}

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function titles(): string[] {
  return [...document.querySelectorAll<HTMLElement>('[data-slot="toast"]')]
    .filter((card) => !card.hasAttribute("data-ending-style"))
    .map((card) => card.textContent ?? "");
}

function card(title: string): HTMLElement {
  const found = [...document.querySelectorAll<HTMLElement>('[data-slot="toast"]')].find(
    (item) => !item.hasAttribute("data-ending-style") && item.textContent.includes(title),
  );

  if (found === undefined) throw new Error(`Missing toast ${title}`);

  return found;
}

export async function run(): Promise<string> {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  const closed: string[] = [];

  try {
    flushSync(() =>
      root.render(
        <ToastProvider>
          <ToastStack />
        </ToastProvider>,
      ),
    );
    const say = (title: string) =>
      toast.add({ title, timeout: 0, onClose: () => closed.push(title) });

    say("Saved");
    await nextFrame();
    say("Saved");
    await nextFrame();
    const bumped = card("Saved");
    check(bumped.textContent.includes("×2"), "A repeat counts up");
    const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animations = bumped.getAnimations().filter((item) => item instanceof CSSAnimation);
    check(
      animations.length === (reduced ? 0 : 1),
      `A frontmost repeat bumps ${reduced ? "not at all" : "once"}, ran ${animations.length}`,
    );

    say("Copied");
    say("Moved");
    await nextFrame();
    check(titles()[0].includes("Moved"), `Newest is in front: ${titles().join(" | ")}`);
    say("Saved");
    await nextFrame();
    const order = titles();
    check(order[0].includes("Saved"), `A buried repeat comes to the front: ${order.join(" | ")}`);
    check(order.length === 3, `A buried repeat leaves one copy, not ${order.length}`);
    check(card("Saved").textContent.includes("×3"), "A buried repeat keeps counting");
    check(closed.length === 0, `Resurfacing closes nothing for the caller: ${closed.join()}`);

    say("Moved");
    await nextFrame();
    check(titles()[0].includes("Moved"), `Moved resurfaces too: ${titles().join(" | ")}`);
    say("Moved");
    await nextFrame();
    check(card("Moved").textContent.includes("×3"), "The front repeat counts in place");

    toast.close();

    return "passed";
  } finally {
    root.unmount();
    host.remove();
  }
}
