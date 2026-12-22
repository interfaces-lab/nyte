import { useRef } from "react";
import type { ReactElement } from "react";
import { PlayPause, createLensFilm, filmPath, useFilm } from "./film";
import type { FilmStart, LensFilm } from "./film";

function pageLoaded(): Promise<void> {
  return document.readyState === "complete"
    ? Promise.resolve()
    : new Promise((done) => addEventListener("load", () => done(), { once: true }));
}

function AgentsPlane(): ReactElement {
  const host = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  const film = useFilm(
    (input: FilmStart) =>
      new Promise<LensFilm | null>((resolve) => {
        const plane = host.current;
        const surface = canvas.current;
        if (plane === null || surface === null) {
          resolve(null);
          return;
        }
        let near = false;
        let loaded = false;
        let begun = false;
        const begin = (): void => {
          if (begun || input.signal.aborted) return;
          begun = true;
          wide.disconnect();
          close.disconnect();
          createLensFilm(surface, {
            host: plane,
            board: "agents-at-work",
            motion: input.motion,
            onReady: input.onReady,
            onLost: input.onLost,
          }).then(resolve, () => resolve(null));
        };
        const wide = new IntersectionObserver(
          ([entry]) => {
            near = entry?.isIntersecting ?? false;
            if (near && loaded) begin();
          },
          { rootMargin: "100% 0px" },
        );
        const close = new IntersectionObserver(
          ([entry]) => {
            if (entry?.isIntersecting) begin();
          },
          { rootMargin: "10% 0px" },
        );
        void pageLoaded().then(() => {
          loaded = true;
          if (near) begin();
        });
        wide.observe(plane);
        close.observe(plane);
        input.signal.addEventListener("abort", () => {
          wide.disconnect();
          close.disconnect();
          if (!begun) resolve(null);
        });
      }),
  );

  return (
    <div ref={host} className="agents-plane rs-plane" data-variant="video">
      <picture className="still rs-plane">
        <source
          srcSet={filmPath("agents-at-work", "poster-tall")}
          media="(prefers-reduced-motion: reduce) and (max-aspect-ratio: 4/5)"
        />
        <source
          srcSet={filmPath("agents-at-work", "poster-wide")}
          media="(prefers-reduced-motion: reduce)"
        />
        <source srcSet={filmPath("agents-at-work", "tall")} media="(max-aspect-ratio: 4/5)" />
        <img
          src={filmPath("agents-at-work", "wide")}
          alt="Nyte's sidebar, seen close up at an angle: chats moving between needing you, Working and Done."
          width="2880"
          height="1800"
          loading="lazy"
          decoding="async"
          className="rs-plane"
        />
      </picture>
      <canvas
        ref={canvas}
        aria-hidden="true"
        className={film.live ? "rs-plane live" : "rs-plane"}
      />
      {film.controls && <PlayPause playing={!film.paused} onClick={film.toggle} />}
    </div>
  );
}

/** The statement card beside the sidebar film. */
export function Intro() {
  return (
    <section className="intro-card rs" aria-labelledby="intro-title">
      <div className="intro-text rs">
        <div className="intro-copy rs">
          <h2 id="intro-title" className="rs">
            Nyte is a workspace for coding agents. Every chat gets an editor, terminals, a browser
            and git beside it.
          </h2>{" "}
          <p className="rs">
            Run Claude Code, Codex, OpenCode or Nyte's own agent on any model. Chats keep running on
            your machine's server after you quit, and you can script them.
          </p>{" "}
          <p className="coda rs">On your Mac, and on your iPhone.</p>
        </div>
      </div>{" "}
      <div className="intro-film rs">
        <AgentsPlane />
      </div>
    </section>
  );
}
