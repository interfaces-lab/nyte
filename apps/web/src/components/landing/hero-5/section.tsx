import type { ReactNode } from "react";

export const tileClass =
  "rounded-xl bg-(--site-panel) ring-1 ring-border-subtle ring-inset outline-none transition duration-300 ease-nav";

export const tileInvertClass =
  "hover:bg-foreground hover:text-background focus-visible:bg-foreground focus-visible:text-background";

export const brandTileClass =
  "rounded-xl bg-(--hero-blue) text-white outline-none transition-colors duration-300 ease-nav hover:bg-(--hero-blue-hover) focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";

interface SectionProps {
  id: string;
  title: ReactNode;
  line?: string;
  children: ReactNode;
}

export function Section({ id, title, line, children }: SectionProps) {
  return (
    <section aria-labelledby={id} className="mx-auto w-site px-(--site-pad) pt-section">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between sm:gap-12">
        <h2 id={id} className="font-display text-section font-medium">
          {title}
        </h2>
        {line ? (
          <p className="max-w-[24rem] text-body/6 text-pretty text-muted-foreground sm:pb-1">
            {line}
          </p>
        ) : null}
      </div>
      <div className="mt-10">{children}</div>
    </section>
  );
}
