/// <reference types="vite/client" />
import { createComponent, ErrorBoundary, onCleanup } from "solid-js";
import type { JSX } from "solid-js";
import { $$component as proxyComponent } from "solid-refresh/dist/solid-refresh.mjs";
import { message, notice } from "./host.ts";

export { $$context, $$decline, $$refresh, $$registry } from "solid-refresh/dist/solid-refresh.mjs";

/**
 * Stock solid-refresh, with every refreshed component behind an error boundary: a component the edit
 * breaks draws nothing and says why on the notice line, and the next save tries it again.
 */
export function $$component<P extends Record<string, unknown>>(
  ...args: Parameters<typeof proxyComponent<P>>
): (props: P) => JSX.Element {
  const proxy = proxyComponent(...args);
  const id = args[1];

  return (props) =>
    createComponent(ErrorBoundary, {
      fallback(error: unknown, reset: () => void) {
        queueMicrotask(() => notice(`${id} failed: ${message(error)}`));
        import.meta.hot?.on("vite:afterUpdate", reset);
        onCleanup(() => import.meta.hot?.off("vite:afterUpdate", reset));

        return null;
      },
      get children() {
        return createComponent(proxy, props);
      },
    });
}
