import { Faq } from "../next/faq";
import { SiteFooter } from "../plate/site-footer";
import { TwinDefs } from "../twin";
import { CardStack } from "../home/card";
import { Bento } from "./bento";
import { Closing } from "./closing";
import { Hero } from "./hero";
import { Intro } from "./intro";
import { pageFrames } from "./scenes";

export function SitePage() {
  return (
    <main className="min-w-0 flex-1">
      <TwinDefs frames={pageFrames()} />
      <CardStack>
        <Hero />
        <Intro />
        <Bento />
        <div className="pb-section">
          <Faq />
        </div>
        <Closing />
      </CardStack>
      <SiteFooter />
    </main>
  );
}
