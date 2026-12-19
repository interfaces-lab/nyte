import { createFileRoute } from "@tanstack/react-router";
import { CoreMosaic } from "~/components/landing/hero-5/core-mosaic";
import { Hero5 } from "~/components/landing/hero-5/hero-5";
import { ProductCards } from "~/components/landing/hero-5/product-cards";
import { InstallCard } from "~/components/landing/plate/install-card";
import { SiteFooter } from "~/components/landing/plate/site-footer";

/** The landing page at `/`. */
export const Route = createFileRoute("/_site/")({
  component: LandingPage,
});

function LandingPage() {
  return (
    <main className="min-w-0 flex-1">
      <Hero5 />
      <CoreMosaic />
      <ProductCards />
      <div className="mx-auto w-site px-(--site-pad) pt-section pb-24">
        <InstallCard />
      </div>
      <SiteFooter />
    </main>
  );
}
