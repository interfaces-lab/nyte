import { githubUrl } from "~/lib/shared";
import { releasesUrl } from "./hero";

/** The page footer: Nyte's wordmark, its links and the year. */
export function Footer() {
  return (
    <div className="rex-foot rs-foot">
      <footer className="rs-sitefoot">
        <nav className="footer-nav flex flex-wrap items-center gap-x-3 gap-y-2 font-mono text-caption tracking-normal text-ink sm:flex-nowrap sm:gap-5 lg:items-baseline rs-sitefoot">
          <a
            className="mark mr-auto hidden shrink-0 lg:block rs-sitefoot"
            href="/"
            aria-label="Nyte"
          >
            <svg
              viewBox="0 0 152 46.5"
              fill="none"
              xmlns="http://www.w3.org/2000/svg"
              role="img"
              aria-label="Nyte"
              className="h-5 w-auto text-ink"
            >
              <g fill="currentColor" transform="translate(-9.02 -5.6) scale(0.04954)">
                <path d="M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626Z" />
                <path d="M501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015Z" />
                <path d="M644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824Z" />
                <path d="M449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z" />
              </g>
              <text x="42" y="36" fill="currentColor" className="wordmark">
                Nyte
              </text>
            </svg>
          </a>{" "}
          <p className="mr-auto w-full shrink-0 sm:w-auto lg:hidden">{"Nyte \u00A9 2026"}</p>{" "}
          <span
            className="hidden h-px min-w-1.5 flex-1 self-center bg-rule sm:block"
            aria-hidden="true"
          ></span>{" "}
          <a className="shrink-0 underline-offset-4 hover:underline" href={releasesUrl}>
            Releases
          </a>{" "}
          <a className="min-w-0 truncate underline-offset-4 hover:underline" href="/llms.txt">
            llms.txt
          </a>{" "}
          <a className="shrink-0 underline-offset-4 hover:underline" href="/privacy">
            Privacy
          </a>{" "}
          <a className="shrink-0 underline-offset-4 hover:underline" href="/terms">
            Terms
          </a>{" "}
          <a
            className="shrink-0 underline-offset-4 hover:underline"
            href={githubUrl}
            target="_blank"
            rel="noreferrer"
          >
            GitHub
          </a>{" "}
          <p className="hidden shrink-0 lg:block">{"\u00A9 2026"}</p>
        </nav>
      </footer>
    </div>
  );
}
