import { Button } from "@nyte-ai/ui/button";
import type { ButtonVariant } from "@nyte-ai/ui/button";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { use, useRef, useState, useSyncExternalStore } from "react";
import type { ReactNode, RefObject } from "react";
import { createPortal } from "react-dom";
import { useLocation, useMatch } from "@tanstack/react-router";
import { HrefLink } from "~/components/site/href-link";
import { DocNav } from "~/components/site/sidebar";
import { pageContent } from "~/lib/content";
import type { NavSection } from "~/lib/docs";

const subscribeToNothing = () => () => undefined;

const siteLinkClass =
  "block rounded-full px-2.5 py-1.5 text-muted-foreground hover:bg-foreground/5 hover:text-foreground";

/**
 * The site menu on narrow screens: the docs sidebar with the open docs page's
 * headings, then the `site` links and GitHub.
 */
export function SiteMobileNav({
  docs,
  site,
  githubHref,
}: {
  docs: readonly NavSection[];
  site: readonly NavSection[];
  githubHref: string;
}) {
  return (
    <MobileMenu
      buttonVariant="outline"
      buttonClassName="hidden size-(--site-nav-control) max-lg:inline-flex"
      pill
    >
      {(close) => (
        <div className="mx-auto flex w-full max-w-xl flex-col gap-8">
          <MobileDocNav sections={docs} onNavigate={close} />
          <nav
            className="flex flex-col gap-6 border-t border-border-subtle pt-6 text-lg/7"
            aria-label="Site"
          >
            {site.map((section) => (
              <div key={section.label ?? section.items[0].href}>
                {section.label ? (
                  <h2 className="px-2.5 pb-1 font-normal text-tertiary-foreground">
                    {section.label}
                  </h2>
                ) : null}
                {section.items.map((item) => (
                  <HrefLink
                    key={item.href}
                    href={item.href}
                    className={siteLinkClass}
                    onClick={close}
                  >
                    {item.title}
                  </HrefLink>
                ))}
              </div>
            ))}
            <a
              href={githubHref}
              target="_blank"
              rel="noreferrer"
              className={siteLinkClass}
              onClick={close}
            >
              GitHub
            </a>
          </nav>
        </div>
      )}
    </MobileMenu>
  );
}

function MobileDocNav({
  sections,
  onNavigate,
}: {
  sections: readonly NavSection[];
  onNavigate: () => void;
}) {
  const page = useMatch({ from: "/_site/docs/$", shouldThrow: false })?.loaderData;
  const toc = page ? use(pageContent(page).load()).toc : [];

  return (
    <DocNav
      className="flex flex-col gap-6 text-lg/7"
      sections={sections}
      toc={toc.filter((entry) => entry.depth === 2)}
      onNavigate={onNavigate}
    />
  );
}

/**
 * A menu button for narrow screens that opens a panel over the page.
 * `children` renders the panel's content and gets a function that closes it.
 * The content renders on the first open. The panel closes on Escape and when
 * the page changes.
 */
export function MobileMenu({
  buttonVariant = "ghost",
  buttonClassName,
  pill = false,
  panelClassName,
  children,
}: {
  buttonVariant?: ButtonVariant;
  buttonClassName?: string;
  pill?: boolean;
  panelClassName?: string;
  children: (close: () => void) => ReactNode;
}) {
  const pathname = useLocation({ select: (location) => location.pathname });
  const [openedOn, setOpenedOn] = useState<string | null>(null);
  const [used, setUsed] = useState(false);
  const open = openedOn === pathname;

  const onClient = useSyncExternalStore(
    subscribeToNothing,
    () => true,
    () => false,
  );

  const toggle = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const close = () => setOpenedOn(null);

  return (
    <>
      <Button
        ref={toggle}
        variant={buttonVariant}
        size="lg"
        iconOnly
        pill={pill}
        aria-label={open ? "Close navigation" : "Open navigation"}
        aria-expanded={open}
        aria-controls="site-menu"
        data-open={open || undefined}
        icon={open ? "x" : "menu"}
        className={buttonClassName}
        onClick={() => {
          setUsed(true);
          setOpenedOn(open ? null : pathname);
        }}
      />
      {open ? <OpenMenu panel={panel} toggle={toggle} onClose={close} /> : null}
      {onClient
        ? createPortal(
            <div
              ref={panel}
              id="site-menu"
              aria-label="Navigation"
              tabIndex={-1}
              inert={!open}
              data-open={open || undefined}
              className={`site-menu lg:hidden ${panelClassName ?? ""}`}
            >
              {used ? children(close) : null}
            </div>,
            document.body,
          )
        : null}
    </>
  );
}

function OpenMenu(props: {
  panel: RefObject<HTMLDivElement | null>;
  toggle: RefObject<HTMLButtonElement | null>;
  onClose: () => void;
}) {
  useMountEffect(() => {
    const root = document.documentElement;

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      props.onClose();
      props.toggle.current?.focus();
    };

    root.dataset.menuOpen = "";
    props.panel.current?.focus();
    document.addEventListener("keydown", onKey);

    return () => {
      delete root.dataset.menuOpen;
      document.removeEventListener("keydown", onKey);
    };
  });

  return null;
}
