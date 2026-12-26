import { Button } from "@nyte-ai/ui/button";
import { Kbd } from "@nyte-ai/ui/kbd";
import { ToastProvider, ToastStack } from "@nyte-ai/ui/toast";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";
import { MobileMenu } from "~/components/site-nav/mobile-menu";
import { SearchDialog, useSearchShortcut } from "~/components/site-nav/search";
import { useNav } from "~/lib/pages";
import { designRoute } from "~/lib/shared";
import { DesignWordmark } from "./mark";
import { DesignNav } from "./nav";

export function DesignShell({ children }: { children: ReactNode }) {
  const [searching, setSearching] = useState(false);

  useSearchShortcut(setSearching);

  return (
    <div className="doc design">
      <header className="design-bar">
        <Link to={designRoute} aria-label="Nyte Design, home" className="design-home">
          <DesignWordmark />
        </Link>
        <div className="design-bar-actions">
          <Button
            size="lg"
            iconOnly
            icon="search"
            aria-label="Search"
            onClick={() => setSearching(true)}
          />
          <MobileMenu panelClassName="design-menu">
            {(close) => <DesignNav onNavigate={close} />}
          </MobileMenu>
        </div>
      </header>
      <div className="design-frame">
        <aside className="design-rail">
          <Link to={designRoute} aria-label="Nyte Design, home" className="design-home">
            <DesignWordmark />
          </Link>
          <Button
            variant="outline"
            icon="search"
            className="*:flex-1"
            onClick={() => setSearching(true)}
          >
            <span className="flex-1 text-start">Search</span>
            <Kbd keys={["⌘", "K"]} />
          </Button>
          <div className="design-rail-scroll">
            <DesignNav />
          </div>
        </aside>
        {children}
      </div>
      <SearchDialog
        open={searching}
        onOpenChange={setSearching}
        sections={useNav().design}
        site="design"
      />
      <ToastProvider>
        <ToastStack />
      </ToastProvider>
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
