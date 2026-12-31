/** A control's accessible name, height and whether its ends are fully round. */
export interface ControlLook {
  readonly name: string;
  readonly round: boolean;
  readonly height: number;
}

const CANDIDATES = 'button, a, [role="button"], [data-slot="input-group"]';

/** Every shown NDS button, select trigger and text field under `root`, and whether its ends are fully round. */
export function controlLooks(root: ParentNode): ControlLook[] {
  return [...root.querySelectorAll<HTMLElement>(CANDIDATES)]
    .filter((element) => element.getBoundingClientRect().height > 0 && drawsControl(element))
    .map(look);
}

function drawsControl(element: HTMLElement): boolean {
  if (element.dataset.slot === "input-group") return true;

  const declared = (node: Element | null): boolean =>
    node !== null && getComputedStyle(node).getPropertyValue("--_btn-height") !== "";

  return declared(element) && !declared(element.parentElement);
}

function look(element: HTMLElement): ControlLook {
  const style = getComputedStyle(element);
  const { height } = element.getBoundingClientRect();
  const corner = Math.max(
    ...[
      style.borderStartStartRadius,
      style.borderStartEndRadius,
      style.borderEndStartRadius,
      style.borderEndEndRadius,
    ].map((radius) => Number.parseFloat(radius)),
  );

  return {
    name: element.getAttribute("aria-label") ?? element.textContent.trim(),
    round: corner >= height / 2,
    height,
  };
}
