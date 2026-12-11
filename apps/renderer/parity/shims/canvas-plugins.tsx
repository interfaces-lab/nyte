import type { ReactNode } from "react";

export function drawPart(): ReactNode {
  return null;
}

export async function admitDraft<T>(
  draft: T,
): Promise<{ readonly kind: "admitted"; readonly draft: T }> {
  return { kind: "admitted", draft };
}

export function installedClientPlugins() {
  return { renderers: [], dispose: () => undefined };
}
