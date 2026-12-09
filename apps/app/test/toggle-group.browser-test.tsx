import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { Toggle } from "@nyte-ai/ui/toggle";
import { ToggleGroup } from "@nyte-ai/ui/toggle-group";
import "../src/theme/tokens.stylex.ts";

function check(condition: boolean, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

const nextFrame = () =>
  new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

function mount(multiple: boolean): HTMLElement {
  const host = document.createElement("div");
  document.body.append(host);
  flushSync(() =>
    createRoot(host).render(
      <ToggleGroup multiple={multiple} defaultValue={["low"]} aria-label="Effort">
        <Toggle value="low">Low</Toggle>
        <Toggle value="medium">Medium</Toggle>
        <Toggle value="high">Highest</Toggle>
      </ToggleGroup>,
    ),
  );

  const group = host.firstElementChild;
  if (!(group instanceof HTMLElement)) throw new Error("Missing group");

  return group;
}

function toggle(group: HTMLElement, label: string): HTMLElement {
  const found = [...group.querySelectorAll("button")].find((each) => each.textContent === label);
  if (found === undefined) throw new Error(`Missing ${label}`);

  return found;
}

function indicator(group: HTMLElement): HTMLElement | null {
  return group.querySelector('[data-slot="toggle-group-indicator"]');
}

function covers(marker: HTMLElement, target: HTMLElement): boolean {
  const a = marker.getBoundingClientRect();
  const b = target.getBoundingClientRect();

  return [
    [a.left, b.left],
    [a.top, b.top],
    [a.width, b.width],
    [a.height, b.height],
  ].every(([x = 0, y = 0]) => Math.abs(x - y) < 0.5);
}

function transparent(element: HTMLElement): boolean {
  return getComputedStyle(element).backgroundColor === "rgba(0, 0, 0, 0)";
}

export async function run(): Promise<string> {
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const single = mount(false);
  const marker = indicator(single);

  check(marker !== null, "A single-select group draws a pressed indicator");
  check(covers(marker, toggle(single, "Low")), "The indicator starts on the pressed toggle");
  check(transparent(toggle(single, "Low")), "A grouped toggle leaves its fill to the indicator");
  check(getComputedStyle(marker).backgroundColor !== "rgba(0, 0, 0, 0)", "The indicator is filled");

  await nextFrame();
  toggle(single, "Highest").click();
  await nextFrame();

  if (reduce) {
    check(covers(marker, toggle(single, "Highest")), "Reduced motion moves the indicator at once");
  } else {
    check(
      marker.getAnimations().some((each) => each instanceof CSSTransition),
      "The indicator slides to the newly pressed toggle",
    );
    await Promise.all(marker.getAnimations().map((each) => each.finished));
    check(covers(marker, toggle(single, "Highest")), "The indicator lands on the pressed toggle");
  }

  toggle(single, "Highest").click();
  await nextFrame();
  await Promise.all(marker.getAnimations().map((each) => each.finished));
  check(getComputedStyle(marker).opacity === "0", "Clearing the group hides the indicator");

  const multiple = mount(true);
  check(indicator(multiple) === null, "A multiple-select group has no sliding indicator");
  check(!transparent(toggle(multiple, "Low")), "A multiple-select toggle keeps its own fill");

  return "passed";
}
