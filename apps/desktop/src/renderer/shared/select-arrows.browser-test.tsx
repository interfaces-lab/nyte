import { applyDisplayMode } from "@nyte-ai/ui/appearance";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@nyte-ai/ui/select";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import "../theme/tokens.stylex.ts";

const OPTIONS = Array.from({ length: 60 }, (_, index) => `Theme ${String(index + 1)}`);

const settled = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 300));

function slot(name: string): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-slot="${name}"]`);
}

function edges(name: string): Record<"top" | "right" | "bottom" | "left", boolean> | null {
  const popup = slot("select-content")?.getBoundingClientRect();
  const arrow = slot(name)?.getBoundingClientRect();

  if (popup === undefined || arrow === undefined) return null;
  const against = (gap: number): boolean => gap > 0 && gap <= 1.01;

  return {
    top: against(arrow.top - popup.top),
    right: against(popup.right - arrow.right),
    bottom: against(popup.bottom - arrow.bottom),
    left: against(arrow.left - popup.left),
  };
}

const arrows = () => ({
  up: edges("select-scroll-up-arrow"),
  down: edges("select-scroll-down-arrow"),
});

export async function run(): Promise<string> {
  applyDisplayMode("dark");
  const host = document.createElement("div");
  host.style.padding = "200px";
  document.body.append(host);
  const root = createRoot(host);

  try {
    flushSync(() =>
      root.render(
        <Select defaultValue={OPTIONS[0]}>
          <SelectTrigger aria-label="Theme">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {OPTIONS.map((option) => (
              <SelectItem key={option} value={option}>
                {option}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>,
      ),
    );
    slot("select-trigger")?.click();
    await settled();
    const atStart = arrows();
    const list = slot("select-list");

    if (list === null) throw new Error("The select didn't open");
    list.scrollTop = 300;
    await settled();
    const between = arrows();
    list.scrollTop = list.scrollHeight;
    await settled();

    return JSON.stringify({ atStart, between, atEnd: arrows() });
  } finally {
    root.unmount();
    host.remove();
  }
}
