import { Link } from "@tanstack/react-router";
import { pageSlug } from "~/lib/design-catalog";
import type { CatalogEntry } from "~/lib/design-catalog";
import { Specimen } from "./specimens";

export function SpecimenTile({ entry }: { entry: CatalogEntry }) {
  return (
    <article className="design-tile">
      <div className="design-canvas">
        <Link
          to={entry.page.url}
          className="design-tile-backdrop"
          tabIndex={-1}
          aria-hidden="true"
        />
        <div className="design-specimen">
          <Specimen slug={pageSlug(entry.page)} />
        </div>
      </div>
      <div className="design-tile-caption">
        <h2 className="design-tile-name">
          <Link to={entry.page.url}>{entry.page.title}</Link>
        </h2>
      </div>
    </article>
  );
}
