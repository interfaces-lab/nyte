const KEY_OWNERS =
  'input, textarea, select, [contenteditable], [role="textbox"], [role="menu"], [role="listbox"], [role="dialog"]:not([aria-modal="false"]), [role="alertdialog"]:not([aria-modal="false"])';

export function focusedElement(): Element | null {
  let active = document.activeElement;

  while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;

  return active;
}

function focusPath(): readonly Element[] {
  const path: Element[] = [];

  for (let node = focusedElement(); node !== null;) {
    path.push(node);
    const root = node.getRootNode();
    node = node.parentElement ?? (root instanceof ShadowRoot ? root.host : null);
  }

  return path;
}

export function keyOwner(): Element | undefined {
  return focusPath().find((element) => element.matches(KEY_OWNERS));
}

export function focusIfLost(focus: () => void): void {
  requestAnimationFrame(() => {
    const active = document.activeElement;

    if (active === null || active === document.body) focus();
  });
}
