import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { createElement } from "react";
import type { ComponentType, ReactElement } from "react";
import { deferred, useDeferred } from "./deferred.ts";
import { useRevealHold } from "./window-reveal.tsx";

// WARNING: not React.lazy. Once a Suspense fallback shows, React keeps it up for 300 ms.
export function deferredComponent<Props extends object>(
  request: () => Promise<ComponentType<Props>>,
): (props: Props) => ReactElement | null {
  const component = deferred(request);

  return function DeferredComponent(props) {
    const loaded = useDeferred(component);

    useRevealHold(loaded.kind === "loading");
    useMountEffect(() => void component.load());

    return loaded.kind === "ready" ? createElement(loaded.module, props) : null;
  };
}
