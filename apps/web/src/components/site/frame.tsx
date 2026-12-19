import { createContext } from "react";
import type { ReactNode } from "react";
import type { NavSection } from "~/lib/docs";

export const DocSections = createContext<readonly NavSection[]>([]);

/** The frame of a docs or legal page. It gives `sections` to the sidebar inside through {@link DocSections}. */
export function DocFrame({
  sections,
  children,
}: {
  sections: readonly NavSection[];
  children: ReactNode;
}) {
  return (
    <div className="doc flex min-w-0 flex-1 flex-col">
      <div className="doc-frame">
        <DocSections value={sections}>{children}</DocSections>
      </div>
    </div>
  );
}
