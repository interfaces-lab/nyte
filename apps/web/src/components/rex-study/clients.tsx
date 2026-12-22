import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState } from "react";
import type { CSSProperties } from "react";
import { githubUrl } from "~/lib/shared";

interface Shot {
  readonly name: string;
  readonly shot: string;
  readonly width: number;
  readonly height: number;
  readonly alt: string;
}

const SHOTS: readonly Shot[] = [
  {
    name: "Mac",
    shot: "mac",
    width: 834,
    height: 580,
    alt: "Nyte on a Mac: six chats in panes beside a browser showing the site one of them built",
  },
  {
    name: "iPhone",
    shot: "iphone",
    width: 852,
    height: 639,
    alt: "Nyte on iPhone: the same chats, one waiting for an answer, and that chat open",
  },
  {
    name: "Terminal",
    shot: "terminal",
    width: 834,
    height: 580,
    alt: "Nyte in a terminal: the same chat in nyte, asking to approve a deploy",
  },
];

const FROM_SOURCE = ["Linux"] as const;

const ROTATE_MS = 5000;

const base = "/landing/cards";

function shotStyle(shot: Shot): CSSProperties {
  return {
    aspectRatio: `${shot.width} / ${shot.height}`,
    "--shot-w": String(shot.width),
    "--win-w": String(shot.width - 66),
    "--room": "33",
  };
}

function decoded(image: HTMLImageElement): Promise<void> {
  return new Promise((done) => {
    const settle = () => {
      void image
        .decode()
        .catch(() => undefined)
        .then(done);
    };
    if (image.complete) settle();
    else {
      image.addEventListener("load", settle, { once: true });
      image.addEventListener("error", () => done(), { once: true });
    }
  });
}

function revealWhenDecoded(stack: HTMLElement): () => void {
  const images = [...stack.querySelectorAll("img")];
  if (images.every((image) => image.complete)) return () => undefined;
  stack.style.visibility = "hidden";
  let gone = false;
  void Promise.all(images.map(decoded)).then(() => {
    if (!gone) stack.style.visibility = "";
  });
  return () => {
    gone = true;
  };
}

/** The platform picker with its screenshots, and the about card. */
export function Clients() {
  const [shown, setShown] = useState(0);
  const [loaded, setLoaded] = useState<readonly boolean[]>(() => SHOTS.map((_, i) => i === 0));
  const card = useRef<HTMLElement>(null);
  const stack = useRef<HTMLDivElement>(null);
  const shownRef = useRef(0);
  const picked = useRef(false);

  const load = (index: number) => {
    setLoaded((current) =>
      current[index] ? current : current.map((was, i) => was || i === index),
    );
  };

  useMountEffect(() => {
    const element = card.current;
    if (element === null || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let timer = 0;
    const observer = new IntersectionObserver(([entry]) => {
      clearInterval(timer);
      if (!(entry?.isIntersecting ?? false) || picked.current) return;
      load((shownRef.current + 1) % SHOTS.length);
      timer = window.setInterval(() => {
        if (picked.current) {
          clearInterval(timer);
          return;
        }
        shownRef.current = (shownRef.current + 1) % SHOTS.length;
        setShown(shownRef.current);
        load((shownRef.current + 1) % SHOTS.length);
      }, ROTATE_MS);
    });
    observer.observe(element);
    return () => {
      clearInterval(timer);
      observer.disconnect();
    };
  });

  useMountEffect(() => (stack.current === null ? undefined : revealWhenDecoded(stack.current)));

  return (
    <div className="pair-row rs">
      <section ref={card} className="clients-card rs" aria-labelledby="clients-title">
        <div className="client-shots rs" id="client-shots">
          {SHOTS.map((shot, index) => (
            <picture
              key={shot.shot}
              className={index === shown ? "client-shot rs shown" : "client-shot rs"}
              style={shotStyle(shot)}
            >
              {loaded[index] && (
                <>
                  <source
                    media="(prefers-color-scheme: dark)"
                    srcSet={`${base}/${shot.shot}-dark.webp 1x, ${base}/${shot.shot}-dark@2x.webp 2x`}
                    className="rs"
                  />
                  <img
                    src={`${base}/${shot.shot}.webp`}
                    srcSet={`${base}/${shot.shot}.webp 1x, ${base}/${shot.shot}@2x.webp 2x`}
                    width={shot.width}
                    height={shot.height}
                    alt={index === shown ? shot.alt : ""}
                    loading="lazy"
                    decoding="async"
                    className="rs"
                  />
                </>
              )}
            </picture>
          ))}
        </div>{" "}
        <div className="clients-copy rs">
          <h2 id="clients-title" className="rs">
            Made for every screen you own.
          </h2>{" "}
          <p className="rs">
            Apps for Mac and iPhone, and nyte in your terminal. Linux builds from source for now.
          </p>{" "}
          <div className="client-picker rs">
            <div className="picker-group rs">
              <span className="picker-label rs" id="apps-label">
                Apps
              </span>{" "}
              <div className="picker-items rs" role="tablist" aria-labelledby="apps-label">
                {SHOTS.map((shot, index) => (
                  <button
                    key={shot.shot}
                    type="button"
                    role="tab"
                    aria-selected={index === shown}
                    aria-controls="client-shots"
                    className="rs"
                    onPointerEnter={() => load(index)}
                    onFocus={() => load(index)}
                    onClick={() => {
                      load(index);
                      picked.current = true;
                      shownRef.current = index;
                      setShown(index);
                    }}
                  >
                    {shot.name}
                  </button>
                ))}
              </div>
            </div>{" "}
            <span className="picker-divider rs" aria-hidden="true"></span>{" "}
            <div className="picker-group rs">
              <span className="picker-label rs" id="servers-label">
                From source
              </span>{" "}
              <ul className="picker-items rs" aria-labelledby="servers-label">
                {FROM_SOURCE.map((name) => (
                  <li key={name} className="server rs">
                    {name}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </div>
      </section>{" "}
      <div className="about-row rs">
        <figure className="stack-card rs">
          <div
            ref={stack}
            className="stack rs"
            role="img"
            aria-label="Nyte's icon lifting off the stack it runs on"
          >
            <img
              className="base rs"
              src={`${base}/stack-base.webp`}
              width="942"
              height="770"
              alt=""
              loading="lazy"
              decoding="async"
            />{" "}
            <span className="cast rs">
              <img
                src={`${base}/stack-shadow.webp`}
                width="942"
                height="796"
                alt=""
                loading="lazy"
                decoding="async"
                className="rs"
              />
            </span>{" "}
            <img
              className="layer rs"
              src={`${base}/stack-layer.webp`}
              width="942"
              height="796"
              alt=""
              loading="lazy"
              decoding="async"
            />
          </div>
        </figure>{" "}
        <section className="manifesto rs">
          <div className="about rs">
            <p className="rs">
              <b className="rs">
                Nyte is open source under the MIT license, and we build it in Nyte.
              </b>
              {
                " One Go server runs every chat, and the Mac app, the iPhone app and the terminal are its clients. Every project it builds on is credited in its notices. "
              }
              <a href={githubUrl} className="rs">
                Read the source
              </a>
            </p>
          </div>
        </section>
      </div>
    </div>
  );
}
