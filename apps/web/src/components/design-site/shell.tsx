import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Link } from "@tanstack/react-router";
import { glyphs } from "~/lib/glyphs";
import { useState } from "react";
import type { ReactNode } from "react";
import { MobileMenu } from "~/components/site-nav/mobile-menu";
import { SearchDialog, useSearchShortcut } from "~/components/site-nav/search";
import { designRoute } from "~/lib/shared";
import { DesignWordmark } from "./mark";
import { DesignNav } from "./nav";

const { IconMagnifyingGlass } = glyphs;

export function DesignShell({ children }: { children: ReactNode }) {
  const [searching, setSearching] = useState(false);

  useSearchShortcut(setSearching);

  return (
    <div className="doc design">
      <FileTypeIconSprite />
      <header className="design-bar">
        <Link to={designRoute} aria-label="Nyte Design, home" className="design-home">
          <DesignWordmark />
        </Link>
        <div className="design-bar-actions">
          <button
            type="button"
            aria-label="Search"
            className="design-bar-button"
            onClick={() => setSearching(true)}
          >
            <IconMagnifyingGlass size={16} />
          </button>
          <MobileMenu buttonClassName="design-bar-button" panelClassName="design-menu">
            {(close) => <DesignNav onNavigate={close} />}
          </MobileMenu>
        </div>
      </header>
      <div className="design-frame">
        <aside className="design-rail">
          <Link to={designRoute} aria-label="Nyte Design, home" className="design-home">
            <DesignWordmark />
          </Link>
          <button type="button" className="design-search" onClick={() => setSearching(true)}>
            <IconMagnifyingGlass size={14} />
            <span>Search</span>
            <Kbd keys={["⌘", "K"]} />
          </button>
          <div className="design-rail-scroll">
            <DesignNav />
          </div>
        </aside>
        {children}
      </div>
      <SearchDialog open={searching} onOpenChange={setSearching} />
    </div>
  );
}

export function DesignMain({
  layout = "page",
  children,
}: {
  layout?: "page" | "bento";
  children: ReactNode;
}) {
  return (
    <main className="design-main" data-layout={layout}>
      {children}
    </main>
  );
}
