function setDataState(element: HTMLElement, name: string, active: boolean): void {
  const value = active ? "true" : "false";

  if (element.dataset[name] !== value) element.dataset[name] = value;
}

export function distanceFromEnd(viewport: HTMLElement): number {
  return viewport.scrollHeight - viewport.clientHeight - viewport.scrollTop;
}

export function topIn(viewport: HTMLElement, element: Element): number {
  return element.getBoundingClientRect().top - viewport.getBoundingClientRect().top;
}

const STICKY_EPSILON = 2;

/**
 * The two things CSS sticky can't know. A prompt as tall as the view, or taller, doesn't stick
 * (rule 18). And while the view is scrolled with no prompt held at its top, the top edge fades.
 */
export function syncSticky(viewport: HTMLElement): void {
  const edge = viewport.getBoundingClientRect().top;
  const height = viewport.clientHeight;
  let stuck = false;

  for (const prompt of viewport.querySelectorAll<HTMLElement>("[data-sticky-prompt]")) {
    const box = prompt.getBoundingClientRect();
    const tall = box.height >= height;
    setDataState(prompt, "stickyDisabled", tall);

    if (!tall && box.top - edge <= STICKY_EPSILON && box.bottom > edge) stuck = true;
  }

  setDataState(viewport, "topFade", viewport.scrollTop > 0 && !stuck);
}

export function frameHasInput(viewport: HTMLElement): boolean {
  const active = document.activeElement;

  return (
    viewport.querySelector("iframe:hover") !== null ||
    (active instanceof HTMLIFrameElement && viewport.contains(active))
  );
}

export function scrollsWithin(target: EventTarget | null, root: HTMLElement): boolean {
  const node = target instanceof HTMLElement ? target : null;

  if (node === null || node === root) return false;

  const scrolls =
    node.scrollHeight > node.clientHeight && /auto|scroll/.test(getComputedStyle(node).overflowY);

  return scrolls || scrollsWithin(node.parentElement, root);
}

export function navigates(event: KeyboardEvent): boolean {
  const editing =
    event.target instanceof HTMLElement &&
    event.target.closest("input, textarea, select, [contenteditable]") !== null;

  return (
    !event.defaultPrevented &&
    (event.key === "Tab" ||
      (!editing && /^(Arrow(Up|Down)|Page(Up|Down)|Home|End| )$/.test(event.key)))
  );
}

export function pages(event: KeyboardEvent): boolean {
  return (
    !event.defaultPrevented &&
    !event.altKey &&
    !event.ctrlKey &&
    !event.metaKey &&
    !event.shiftKey &&
    (event.key === "PageUp" || event.key === "PageDown") &&
    event.target instanceof Element &&
    event.target.closest("[data-composer-frame]") !== null
  );
}

export function navigatesUp(event: KeyboardEvent): boolean {
  return /^(ArrowUp|PageUp|Home)$/.test(event.key) || (event.key === " " && event.shiftKey);
}

export function syncScrollButton(viewport: HTMLElement, dock: HTMLElement | null): void {
  const shown = distanceFromEnd(viewport) > 60;
  const button = dock?.querySelector<HTMLElement>("[data-slot='scroll-to-bottom']");

  if (button == null) return;
  setDataState(button, "scrollShown", shown);
  button.ariaHidden = shown ? null : "true";
  const control = button.querySelector("button");

  if (control !== null) control.tabIndex = shown ? 0 : -1;
}
