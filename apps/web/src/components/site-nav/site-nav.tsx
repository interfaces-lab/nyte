import { ControlScope } from "@nyte-ai/ui/control-scope";
import { Link } from "@tanstack/react-router";
import { NyteWordmark } from "~/components/brand/mark";
import { SiteMobileNav } from "~/components/site-nav/mobile-menu";
import { SiteSearch } from "~/components/site-nav/search";
import { SiteNavSections } from "~/components/site-nav/sections";
import { ThemeToggle } from "~/components/site-nav/theme-toggle";
import type { NavSection } from "~/lib/docs";
import { useNav } from "~/lib/pages";
import { designRoute, githubUrl } from "~/lib/shared";
import { products } from "~/lib/products";

const [firstProduct, ...moreProducts] = products;
const productSection: NavSection = {
  label: "Product",
  items: [
    { title: firstProduct.title, href: firstProduct.href },
    ...moreProducts.map(({ title, href }) => ({ title, href })),
  ],
};

const designSite: NavSection = { items: [{ title: "Design", href: designRoute }] };

export function SiteNav() {
  return (
    <header className="sticky top-0 z-30 w-full min-w-0 shrink-0 pt-(--site-nav-top)">
      <div className="mx-auto w-site px-(--site-nav-gutter)">
        <div className="grid h-(--site-nav-height) min-w-0 grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-5 rounded-full bg-background/80 px-(--site-nav-pad) ring-1 ring-border-subtle backdrop-blur-xl transition duration-200 hero:bg-transparent hero:ring-transparent hero:backdrop-blur-none">
          <Link
            to="/"
            aria-label="Nyte, home"
            className="inline-flex items-center pl-2.5 text-foreground hover:opacity-60 hero:text-white"
          >
            <NyteWordmark size={18} />
          </Link>

          <SiteNavSections githubHref={githubUrl} />

          <div className="flex items-center gap-2 justify-self-end hero:scheme-dark">
            <ControlScope shape="pill" size="lg">
              <ThemeToggle />
              <SiteSearch />
              <SiteMobileNav
                docs={useNav().docs}
                site={[productSection, designSite]}
                githubHref={githubUrl}
              />
            </ControlScope>
          </div>
        </div>
      </div>
    </header>
  );
}
