import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { useNav } from "~/lib/pages";
import { DesignMark } from "./mark";
import { DesignMain } from "./shell";
import { hasSpecimen, wideSpecimens } from "./specimens";
import { SpecimenTile } from "./tile";

/**
 * The design site home: the site's title, then a tile for each component page
 * in the sidebar that has a specimen.
 */
export function DesignLanding({ title }: { title: string }) {
  const tiles = useNav().design.flatMap((section) =>
    section.label
      ? section.items.flatMap((item) => {
          const slug = item.href.split("/").at(-1) ?? "";

          return !item.overview && hasSpecimen(slug) ? [{ ...item, slug }] : [];
        })
      : [],
  );

  return (
    <DesignMain layout="bento">
      <ul className="design-bento">
        <li className="design-bento-hero">
          <DesignMark size={32} />
          <h1 className="design-bento-title">{title}</h1>
        </li>
        {tiles.map((tile) => (
          <li key={tile.href} data-wide={wideSpecimens.has(tile.slug) || undefined}>
            <SpecimenTile {...tile} />
          </li>
        ))}
      </ul>
      <ToastProvider>
        <ToastStack />
      </ToastProvider>
    </DesignMain>
  );
}
