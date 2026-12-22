import { Capsules } from "./capsules";
import { Clients } from "./clients";
import { Closing } from "./closing";
import { Drive } from "./drive";
import { Features } from "./features";
import { Footer } from "./footer";
import { Hero } from "./hero";
import { Intro } from "./intro";
import { Localhost } from "./localhost";
import { Nav } from "./nav";
import { Parts } from "./parts";
import { Transfer } from "./transfer";
import { Work } from "./work";

/** The Rex study page. Its sheet, `rex-study.css`, scopes every rule under `.rs-root`. */
export function RexStudyPage() {
  return (
    <div id="page-shell" className="rs-root min-h-screen font-sans font-light text-ink antialiased">
      <div className="rex-home rs-home">
        <Nav />
        <div className="rex split rs stacked">
          <main className="rs">
            <Hero />
            <Intro />
            <Localhost />
            <Transfer />
            <Drive />
            <Clients />
            <Parts />
            <Capsules />
            <Features />
            <Work />
            <Closing />
          </main>
        </div>
        <Footer />
      </div>
    </div>
  );
}
