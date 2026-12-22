const ASSETS = "/landing/drive";

/** Three small scenes: steering a running agent, dropping a file into a chat, pasting a screenshot. */
export function Transfer() {
  return (
    <div className="transfer-row rs">
      <section className="rs-transfer">
        <div className="scene rs-transfer" aria-hidden="true">
          <div className="terminal source rs-transfer">
            <div className="title rs-transfer">
              <img
                className="logo rs-transfer"
                src={`${ASSETS}/claude.svg`}
                width="16"
                height="16"
                alt=""
              />
              {" Claude Code "}
              <span className="rs-transfer">Working</span>
            </div>{" "}
            <code className="rs-transfer">Editing checkout.ts</code>
          </div>{" "}
          <div className="terminal destination rs-transfer">
            <div className="title rs-transfer">
              <svg viewBox="0 0 20 20" className="host rs-transfer">
                <rect x="1.5" y="2.5" width="17" height="12" rx="1.8"></rect>
                <path d="M10 15v2.5M6.5 17.5h7"></path>
              </svg>
              {" This Mac "}
              <span className="rs-transfer">Enter</span>
            </div>{" "}
            <code className="rs-transfer">
              <span className="result rs-transfer">Also cover refunds</span>
            </code>
          </div>
        </div>{" "}
        <div className="copy rs-transfer">
          <h3 className="rs-transfer">Steer a running agent.</h3>{" "}
          <p className="rs-transfer">
            {"Enter joins the run at its next step, \u2318Enter waits until it ends."}
          </p>
        </div>
      </section>{" "}
      <section className="rs-transfer">
        <div className="scene rs-transfer" aria-hidden="true">
          <div className="terminal shell rs-transfer">
            <div className="title rs-transfer">
              <svg viewBox="0 0 20 20" className="host rs-transfer">
                <path d="M2 5.6Q2 4 3.6 4h3.9l1.9 2h7Q18 6 18 7.6v6.8q0 1.6-1.6 1.6H3.6Q2 16 2 14.4Z"></path>
              </svg>
              {" rosas-bakery"}
            </div>{" "}
            <code className="rs-transfer">
              {"Summarize "}
              <span className="result rs-transfer">orders.csv</span>
            </code>
          </div>{" "}
          <div className="drag rs-transfer">
            <svg className="document rs-transfer" viewBox="0 0 56 66">
              <defs>
                <clipPath id="local-transfers-sheet">
                  <path d="M10 1H36L53 18V59Q53 65 47 65H10Q4 65 4 59V7Q4 1 10 1Z"></path>
                </clipPath>
                <linearGradient
                  id="local-transfers-peel"
                  gradientUnits="userSpaceOnUse"
                  x1="44.5"
                  y1="9.5"
                  x2="38.5"
                  y2="15.5"
                >
                  <stop offset="0" stopColor="#eaeef2"></stop>
                  <stop offset="1" stopColor="#f6f8fa"></stop>
                </linearGradient>
                <filter id="local-transfers-peel-blur" x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="1.3"></feGaussianBlur>
                </filter>
              </defs>
              <path
                className="sheet rs-transfer"
                d="M10 1H36L53 18V59Q53 65 47 65H10Q4 65 4 59V7Q4 1 10 1Z"
                fill="#fcfdff"
              ></path>
              <g clipPath="url(#local-transfers-sheet)">
                <path
                  d="M36 1V13Q36 18 41 18H53Z"
                  transform="translate(-1.2 1.8)"
                  fill="#142239"
                  opacity=".12"
                  filter="url(#local-transfers-peel-blur)"
                ></path>
              </g>
              <path d="M36 1V13Q36 18 41 18H53Z" fill="url(#local-transfers-peel)"></path>
              <path
                d="M36 1V13Q36 18 41 18H53"
                fill="none"
                stroke="#14223914"
                strokeWidth="0.6"
              ></path>
              <rect
                x="12"
                y="21"
                width="33"
                height="24"
                rx="2"
                fill="#f1faf6"
                stroke="#74b698"
              ></rect>
              <path d="M12 26h33M12 32h33M12 38h33M23 26v19M34 26v19" stroke="#8fc9af"></path>
              <path d="M12 26v-3q0-2 2-2h29q2 0 2 2v3Z" fill="#29a46d"></path>
              <text x="28" y="58" textAnchor="middle" fill="#60717c" fontSize="10" fontWeight="650">
                CSV
              </text>
            </svg>{" "}
            <span className="rs-transfer">orders.csv</span>{" "}
            <svg className="cursor rs-transfer" viewBox="250 190 250 400" aria-hidden="true">
              <defs>
                <linearGradient id="local-transfers-plus" x1="0" y1="0" x2="0" y2="1">
                  <stop
                    offset="0"
                    style={{ stopColor: "color(display-p3 0.38 0.824 0.22)" }}
                  ></stop>
                  <stop
                    offset="1"
                    style={{ stopColor: "color(display-p3 0.035 0.557 0.02)" }}
                  ></stop>
                </linearGradient>
              </defs>
              <path
                className="rim rs-transfer"
                d="M281 218L404 338L332 340L281 385Z"
                strokeWidth="42"
              ></path>
              <path
                d="M281 218L404 338L332 340L281 385Z"
                fill="white"
                stroke="white"
                strokeWidth="34"
                strokeLinejoin="round"
              ></path>
              <path
                d="M281 218L404 338L332 340L281 385Z"
                fill="#000"
                stroke="#000"
                strokeWidth="4"
                strokeLinejoin="round"
              ></path>
              <circle
                className="badge rs-transfer"
                cx="390"
                cy="475"
                r="90"
                fill="url(#local-transfers-plus)"
              ></circle>
              <path
                d="M340 475H440M390 425V525"
                stroke="white"
                strokeWidth="22"
                strokeLinecap="round"
              ></path>
            </svg>
          </div>
        </div>{" "}
        <div className="copy rs-transfer">
          <h3 className="rs-transfer">Drop a file to mention it.</h3>{" "}
          <p className="rs-transfer">
            Drop a file from Finder into a chat, and Nyte mentions it by its full path.
          </p>
        </div>
      </section>{" "}
      <section className="rs-transfer">
        <div className="scene rs-transfer" aria-hidden="true">
          <div className="terminal agent rs-transfer">
            <div className="title rs-transfer">
              <img
                className="codex rs-transfer"
                src={`${ASSETS}/codex.svg`}
                width="16"
                height="16"
                alt=""
              />
              {" Codex "}
              <small className="rs-transfer">{"\u00B7 rosas-bakery"}</small>
            </div>{" "}
            <code className="rs-transfer">
              {"Fix the spacing in "}
              <span className="result rs-transfer">image.png</span>
            </code>
          </div>{" "}
          <div className="paste rs-transfer">
            <kbd className="rs-transfer">{"\u2318"}</kbd>
            <kbd className="rs-transfer">V</kbd>{" "}
            <picture className="screenshot rs-transfer">
              <source media="(prefers-color-scheme: dark)" srcSet={`${ASSETS}/paste-dark.webp`} />{" "}
              <img
                src={`${ASSETS}/paste-light.webp`}
                width="96"
                height="62"
                loading="lazy"
                alt=""
                className="rs-transfer"
              />
            </picture>
          </div>
        </div>{" "}
        <div className="copy rs-transfer">
          <h3 className="rs-transfer">Show your agent an image.</h3>{" "}
          <p className="rs-transfer">
            {"Paste a screenshot or drop an image into any chat, Claude\u00A0Code and Codex too."}
          </p>
        </div>
      </section>
    </div>
  );
}
