import type { ReactNode } from "react";

interface SectionProps {
  id: string;
  title: ReactNode;
  line: ReactNode;
  children: ReactNode;
}

/**
 * A landing page section: a title and a one-line summary over a grid of
 * {@link BentoCard}s. `id` is the section's anchor and names its heading.
 */
export function BentoSection({ id, title, line, children }: SectionProps) {
  return (
    <section
      id={id}
      aria-labelledby={`${id}-title`}
      className="mx-auto w-site scroll-mt-24 px-(--site-pad) pt-section-lg"
    >
      <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between md:gap-12">
        <h2 id={`${id}-title`} className="font-display text-section font-medium">
          {title}
        </h2>
        <p className="max-w-[26rem] text-body/6 text-muted-foreground md:pb-1">{line}</p>
      </div>
      <ul className="mt-12 grid gap-2 md:grid-cols-6">{children}</ul>
    </section>
  );
}

interface CardProps {
  title: string;
  body: ReactNode;
  span: "third" | "half";
  children: ReactNode;
}

/**
 * A card in a {@link BentoSection}: a decorative vignette over a title and
 * body. On large screens `"third"` takes a third of the row and `"half"`
 * takes half. On medium screens both take half.
 */
export function BentoCard({ title, body, span, children }: CardProps) {
  return (
    <li
      className={`flex min-h-[22rem] flex-col overflow-clip rounded-2xl bg-(--site-panel) ring-1 ring-border-subtle ring-inset ${span === "third" ? "md:col-span-3 lg:col-span-2" : "md:col-span-3"}`}
    >
      <div
        aria-hidden="true"
        className="relative flex min-h-48 flex-1 items-center justify-center overflow-clip px-6 pt-6 select-none"
      >
        {children}
      </div>
      <div className="px-6 pt-5 pb-6">
        <h3 className="text-body/6 font-medium">{title}</h3>
        <p className="mt-1 max-w-[30rem] text-body/6 text-muted-foreground">{body}</p>
      </div>
    </li>
  );
}
