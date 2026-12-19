import { Link } from "@tanstack/react-router";
import { Specimen } from "./specimens";

/** A tile on the design home that shows the specimen named `slug` and links to `href`. */
export function SpecimenTile({ href, title, slug }: { href: string; title: string; slug: string }) {
  return (
    <article className="design-tile">
      <div className="design-canvas">
        <Link to={href} className="design-tile-backdrop" tabIndex={-1} aria-hidden="true" />
        <div className="design-specimen">
          <Specimen slug={slug} />
        </div>
      </div>
      <div className="design-tile-caption">
        <h2 className="design-tile-name">
          <Link to={href}>{title}</Link>
        </h2>
      </div>
    </article>
  );
}
