import { props } from "@stylexjs/stylex";
import type { TerminalSurface } from "./terminal-surface.ts";
import { terminalStyles } from "./terminal.stylex.ts";

export function mountScrollbar(surface: TerminalSurface, element: HTMLElement) {
  const terminal = surface.terminal;
  const bar = document.createElement("div");
  const thumb = document.createElement("div");
  bar.setAttribute("aria-hidden", "true");
  thumb.className = props(terminalStyles.thumb).className ?? "";
  bar.append(thumb);
  element.append(bar);
  let drag: { readonly y: number; readonly offset: number } | undefined;
  let lastBarClass = "";
  let lastThumbSize = -1;
  let lastThumbOffset = -1;

  const render = (): void => {
    const state = terminal.scrollbar();
    const scrollback = state.total - state.length;

    const barClass =
      props(
        terminalStyles.scrollbar,
        drag !== undefined && terminalStyles.scrollbarHeld,
        scrollback <= 0 && terminalStyles.scrollbarEmpty,
      ).className ?? "";

    if (barClass !== lastBarClass) {
      lastBarClass = barClass;
      bar.className = barClass;
    }

    if (scrollback <= 0) return;
    const barHeight = bar.clientHeight;
    const size = Math.max(24, (state.length / state.total) * barHeight);
    const offset = ((barHeight - size) * state.offset) / scrollback;

    if (size !== lastThumbSize) {
      lastThumbSize = size;
      thumb.style.height = `${String(size)}px`;
    }

    if (offset !== lastThumbOffset) {
      lastThumbOffset = offset;
      thumb.style.transform = `translateY(${String(offset)}px)`;
    }
  };

  const scrollTo = (offset: number): void => {
    terminal.scroll(Math.round(offset) - terminal.scrollbar().offset);
    surface.draw(true);
  };

  const scrollback = (): number => {
    const state = terminal.scrollbar();

    return state.total - state.length;
  };

  const press = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    event.preventDefault();
    const travel = bar.clientHeight - thumb.offsetHeight;

    if (event.target !== thumb && travel > 0) {
      const top = event.clientY - bar.getBoundingClientRect().top - thumb.offsetHeight / 2;
      scrollTo((top / travel) * scrollback());
    }

    drag = { y: event.clientY, offset: terminal.scrollbar().offset };
    bar.setPointerCapture(event.pointerId);
    render();
  };

  const move = (event: PointerEvent): void => {
    const travel = bar.clientHeight - thumb.offsetHeight;

    if (drag === undefined || travel <= 0) return;
    scrollTo(drag.offset + ((event.clientY - drag.y) / travel) * scrollback());
  };

  const release = (): void => {
    drag = undefined;
    render();
  };

  bar.addEventListener("pointerdown", press);
  bar.addEventListener("pointermove", move);
  bar.addEventListener("pointerup", release);
  bar.addEventListener("pointercancel", release);

  return {
    render,
    dispose() {
      bar.removeEventListener("pointerdown", press);
      bar.removeEventListener("pointermove", move);
      bar.removeEventListener("pointerup", release);
      bar.removeEventListener("pointercancel", release);
      bar.remove();
    },
  };
}
