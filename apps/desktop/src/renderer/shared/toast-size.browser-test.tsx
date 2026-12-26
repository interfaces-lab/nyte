import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export async function run(): Promise<string> {
  createRoot(document.body.appendChild(document.createElement("div"))).render(
    <ToastProvider>
      <ToastStack />
    </ToastProvider>,
  );
  await wait(100);
  toast.add({ title: "Nyte 0.4.3 is ready", actionProps: { children: "Restart Nyte" } });
  toast.add({ type: "error", title: "Couldn't refresh.", description: "Overloaded. ".repeat(40) });
  await wait(300);

  const cards = [...document.querySelectorAll<HTMLElement>('[data-slot="toast"]')];
  const [front] = cards;
  const words = front?.querySelector("[data-nyte-scrollport]");

  if (front === undefined || words == null) throw new Error("no toast");
  const { backdropFilter: filter, backgroundColor } = getComputedStyle(front);

  words.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
  await wait(400);
  words.scrollTop = words.scrollHeight;
  const { left, top } = front.getBoundingClientRect();

  return JSON.stringify({
    sizes: cards.map((card) => `${String(card.offsetWidth)}x${String(card.offsetHeight)}`),
    filter,
    translucent: backgroundColor.endsWith(" / 0.8)"),
    scrolls: words.scrollTop > 0,
    gapHoldsPointer: front.contains(document.elementFromPoint(left + 60, top - 4)),
  });
}
