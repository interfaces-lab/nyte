import { HrefLink } from "~/components/site/href-link";
import type { NavSection } from "~/lib/docs";
import { useNav } from "~/lib/pages";
import { releasesUrl } from "~/lib/releases";
import { designRoute, githubUrl } from "~/lib/shared";

const linkClass =
  "rounded-sm text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-(--site-panel)";

function footerLinks(nav: readonly NavSection[]) {
  return nav.flatMap((section) =>
    section.label ? [{ title: section.label, href: section.items[0].href }] : section.items,
  );
}

/**
 * The site footer: links to the downloads and GitHub, each docs section, the design system and
 * llms.txt, and the legal pages. The design system's sections stay on its own site.
 */
export function SiteFooter() {
  const nav = useNav();
  const columns = [
    {
      label: "Nyte",
      links: [
        { title: "Download", href: "#install" },
        { title: "Releases", href: releasesUrl },
        { title: "GitHub", href: githubUrl },
      ],
    },
    { label: "Docs", links: footerLinks(nav.docs) },
    {
      label: "Resources",
      links: [
        { title: "Design system", href: designRoute },
        { title: "llms.txt", href: "/llms.txt" },
      ],
    },
    { label: "Legal", links: nav.legal.flatMap((section) => section.items) },
  ];

  return (
    <footer className="plate-edge relative isolate mx-(--plate-inset) mb-(--plate-inset) overflow-clip rounded-(--plate-radius) bg-(--site-panel)">
      <div className="mx-auto w-site px-(--site-pad) pt-section">
        <nav aria-label="Sitemap" className="flex flex-wrap gap-x-16 gap-y-10">
          {columns.map((column) => (
            <div key={column.label} className="min-w-28">
              <h2 className="text-fine/5 text-tertiary-foreground">{column.label}</h2>
              <ul className="mt-3 flex flex-col gap-2 text-body/6">
                {column.links.map((link) => (
                  <li key={link.href}>
                    {link.href.startsWith("/") || link.href.startsWith("#") ? (
                      <HrefLink href={link.href} className={linkClass}>
                        {link.title}
                      </HrefLink>
                    ) : (
                      <a href={link.href} target="_blank" rel="noreferrer" className={linkClass}>
                        {link.title}
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>

        <svg
          aria-hidden="true"
          viewBox="0 0 1000 351"
          className="mt-section block w-full text-foreground opacity-14 select-none dark:opacity-16"
        >
          <defs>
            <pattern id="footer-scanlines" width="8" height="9" patternUnits="userSpaceOnUse">
              <rect width="8" height="3" fill="currentColor" />
            </pattern>
          </defs>
          <text
            x="-35.3"
            y="351"
            textLength="1036"
            lengthAdjust="spacing"
            fill="url(#footer-scanlines)"
            fontSize={482.5}
            className="font-sans font-semibold tracking-mark"
          >
            Nyte
          </text>
        </svg>
      </div>
    </footer>
  );
}
