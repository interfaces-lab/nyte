import { docsRoute, githubUrl } from "~/lib/shared";

const MARK =
  "M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626Z M501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015Z M644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824Z M449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z";

const newIssue = `${githubUrl}/issues/new`;

/** The team card: the badge, and a form that starts a feature request on GitHub with its title. */
export function Work() {
  return (
    <section className="work-card rs" id="nyte-at-work" aria-labelledby="work-title">
      <div className="work-art rs">
        <div className="badge rs-badge nyte" aria-hidden="true">
          <div className="strap rs-badge"></div>{" "}
          <div className="pass rs-badge">
            <div className="slot rs-badge"></div> <span className="wordmark rs-badge">Nyte</span>{" "}
            <svg
              className="portrait rs-badge"
              viewBox="170 117 684 790"
              fill="currentColor"
              fillRule="evenodd"
            >
              <path d={MARK}></path>
            </svg>{" "}
            <div className="name rs-badge">
              {"Agent "}
              <svg viewBox="0 0 90 26" fill="none" stroke="currentColor" className="rs-badge">
                <path
                  strokeWidth="2"
                  d="M1 0v26M8 0v26M17 0v26M24 0v26M33 0v26M37 0v26M44 0v26M57 0v26M64 0v26M73 0v26M82 0v26M89 0v26"
                ></path>
                <path strokeWidth="4" d="M4 0v26M13 0v26M29 0v26M49 0v26M60 0v26M77 0v26"></path>
                <path d="M11 0v26M20 0v26M40 0v26M53 0v26M68 0v26M85 0v26"></path>
              </svg>
            </div>
          </div>{" "}
          <div className="clip rs-badge"></div>
        </div>
      </div>{" "}
      <div className="work-copy rs">
        <h2 id="work-title" className="rs">
          Nyte at work.
        </h2>{" "}
        <section className="rs-signup reserve-banner">
          <p className="flex items-start gap-2 text-small text-ink mb-0">
            Bringing Nyte to your team? It's MIT licensed and runs on your own machines. Tell us
            what your team needs.
          </p>{" "}
          <form
            method="GET"
            action={newIssue}
            className="signup-form relative flex items-center gap-6 border-b border-rule pb-3 mt-6 transition-colors duration-300 hover:border-ink/40 focus-within:border-ink/40 rs-signup"
          >
            <input type="hidden" name="template" value="feature_request.yml" />
            <label className="sr-only" htmlFor="work-request">
              What your team needs
            </label>{" "}
            <input
              id="work-request"
              name="title"
              type="text"
              required
              autoComplete="off"
              placeholder="What your team needs"
              aria-describedby="work-hint"
              defaultValue=""
              className="peer min-w-0 flex-1 appearance-none rounded-none border-0 bg-transparent text-small outline-none transition-colors duration-300 placeholder:text-muted disabled:opacity-100 text-ink"
            />{" "}
            <span id="work-hint" className="sr-only">
              Press return or select the arrow to finish it as a feature request on GitHub.
            </span>{" "}
            <button
              type="submit"
              className="relative shrink-0 cursor-pointer text-small text-ink opacity-30 transition-opacity duration-200 peer-valid:opacity-100 disabled:cursor-default motion-reduce:transition-none rs-signup named"
            >
              {"Request on GitHub "}
              <svg
                aria-hidden="true"
                className="size-[1.2em]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
                strokeLinejoin="round"
              >
                <path d="M11 6H15.5C17.9853 6 20 8.01472 20 10.5C20 12.9853 17.9853 15 15.5 15H4"></path>
                <path d="M6.99998 12C6.99998 12 4.00001 14.2095 4 15C3.99999 15.7906 7 18 7 18"></path>
              </svg>
            </button>
          </form>{" "}
        </section>{" "}
        <div className="work-links rs">
          <a href={`${docsRoute}/remote-access`} className="rs">
            {"Remote access "}
            <span aria-hidden="true" className="rs">
              {"\u2197"}
            </span>
          </a>{" "}
          <a href={`${githubUrl}/blob/main/LICENSE`} rel="external" className="rs">
            {"License "}
            <span aria-hidden="true" className="rs">
              {"\u2197"}
            </span>
          </a>{" "}
          <a href={`${githubUrl}#build-from-source`} rel="external" className="rs">
            {"Build from source "}
            <span aria-hidden="true" className="rs">
              {"\u2197"}
            </span>
          </a>
        </div>
      </div>
    </section>
  );
}
