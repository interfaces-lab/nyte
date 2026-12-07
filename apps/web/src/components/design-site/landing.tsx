import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { catalog, pageSlug } from "~/lib/design-catalog";
import type { DocPage } from "~/lib/docs";
import { DesignMark } from "./mark";
import { DesignMain } from "./shell";
import { hasSpecimen, wideSpecimens } from "./specimens";
import { SpecimenTile } from "./tile";

export function DesignLanding({ page }: { page: DocPage }) {
  const entries = catalog.flatMap((section) =>
    section.entries.filter((entry) => hasSpecimen(pageSlug(entry.page))),
  );

  return (
    <DesignMain layout="bento">
      <ul className="design-bento">
        <li className="design-bento-hero">
          <DesignMark size={32} />
          <h1 className="design-bento-title">{page.title}</h1>
        </li>
        {entries.map((entry) => (
          <li key={entry.page.url} data-wide={wideSpecimens.has(pageSlug(entry.page)) || undefined}>
            <SpecimenTile entry={entry} />
          </li>
        ))}
      </ul>
      <ToastProvider>
        <ToastStack />
      </ToastProvider>
    </DesignMain>
  );
}
