import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useRef, useState } from "react";
import { githubUrl } from "~/lib/shared";

/**
 * The releases page, as `releasesUrl` in `~/lib/releases` has it. That module holds a server
 * function, so the page's client code takes the address from `~/lib/shared`.
 */
export const releasesUrl = `${githubUrl}/releases`;

/** Where every Download on the page goes: the latest release on GitHub, whose notes link the Mac disk image. */
export const downloadUrl = `${releasesUrl}/latest`;

const assets = "/landing/hero";
const windowSizes = "(width < 56rem) calc(120vw - 15px), 60vw";
const phoneSizes = "(width < 56rem) 41vw, 23vw";

const windowStills = [
  {
    name: "hero-window-1130",
    width: 1595,
    media: "(width >= 56rem) and (width >= 2058px) and (height >= 1298px)",
  },
  {
    name: "hero-window-990",
    width: 1398,
    media: "(width >= 56rem) and (width >= 1808px) and (height >= 1142px)",
  },
  {
    name: "hero-window-870",
    width: 1228,
    media: "(width >= 56rem) and (width >= 1590px) and (height >= 1006px)",
  },
  { name: "hero-window", width: 1060, media: undefined },
] as const;

const windowSources = windowStills.flatMap(({ name, width, media }) =>
  (["avif", "webp"] as const).flatMap((type) =>
    (["-dark", ""] as const).map((scheme) => ({
      key: `${name}${scheme}.${type}`,
      srcSet: `${assets}/${name}${scheme}.${type} ${String(width)}w, ${assets}/${name}${scheme}@2x.${type} ${String(width * 2)}w`,
      type: `image/${type}`,
      media:
        scheme === "-dark"
          ? ["(prefers-color-scheme: dark)", media].filter(Boolean).join(" and ")
          : media,
    })),
  ),
);

const dockApps = [
  { name: "finder", src: `${assets}/dock-finder.webp`, x: "42.2", running: true },
  { name: "safari", src: `${assets}/dock-safari.webp`, x: "111", running: true },
  { name: "nyte", src: `${assets}/Icon@2x.webp`, x: "180.3", running: true },
  { name: "settings", src: `${assets}/dock-settings.webp`, x: "249.6", running: false },
] as const;

const entranceScript = `(() => {
  const art = document.currentScript.parentElement;
  art.setAttribute('data-entering', '');
  setTimeout(() => art.dataset.mounted || art.removeAttribute('data-entering'), 6000);
  const imgs = [...art.querySelectorAll('.hero-window-still, .hero-dock img, .hero-phone img')].filter((img) => !img.complete);
  if (!imgs.length) return;
  let left = imgs.length;
  const done = () => --left || art.removeAttribute('data-waiting');
  art.setAttribute('data-waiting', '');
  for (const img of imgs) {
    img.addEventListener('load', done, { once: true });
    img.addEventListener('error', done, { once: true });
  }
})()`;

function idle(timeout: number): Promise<void> {
  return new Promise((done) => {
    if ("requestIdleCallback" in window) requestIdleCallback(() => done(), { timeout });
    else setTimeout(done, 200);
  });
}

function savesData(): boolean {
  if (!("connection" in navigator)) return false;
  const connection = navigator.connection;
  if (typeof connection !== "object" || connection === null) return false;
  const save = "saveData" in connection && connection.saveData === true;
  const slow =
    "effectiveType" in connection &&
    typeof connection.effectiveType === "string" &&
    connection.effectiveType.endsWith("2g");
  return save || slow;
}

function warmLazyImages(): () => void {
  if (savesData()) return () => {};
  const queue = [...document.querySelectorAll<HTMLImageElement>('img[loading="lazy"]')].filter(
    (img) => img.closest("[data-no-warm]") === null,
  );
  let stopped = false;
  const next = async (): Promise<void> => {
    const img = queue.shift();
    if (img === undefined || stopped) return;
    img.loading = "eager";
    await img.decode().catch(() => {});
    return next();
  };
  void next();
  void next();
  return () => {
    stopped = true;
  };
}

function ScreenOverlay() {
  const ref = useRef<HTMLDivElement>(null);
  const [away, setAway] = useState(false);
  useMountEffect(() => {
    const element = ref.current;
    if (element === null) return;
    const observer = new IntersectionObserver(([entry]) =>
      setAway(entry !== undefined && !entry.isIntersecting),
    );
    observer.observe(element);
    return () => observer.disconnect();
  });
  return (
    <div ref={ref} className={`screen-overlay rs-overlay${away ? " away" : ""}`} aria-hidden="true">
      <span className="structure rs-overlay"></span> <span className="band rs-overlay"></span>{" "}
      <span className="grain dark rs-overlay"></span>{" "}
      <span className="grain light rs-overlay"></span>
    </div>
  );
}

/** The arrow in a download button; its disc fills in on hover. */
export function DownloadGlyph() {
  return (
    <svg className="glyph rs" viewBox="0 0 50 50" aria-hidden="true">
      <circle className="disc rs" cx="25" cy="25" r="25"></circle>
      <path
        className="arrow rs"
        d="M24.999775,12 C23.6742168,12 22.5997059,13.0745589 22.5997059,14.400069 L22.5997059,30.8066835 L17.0964197,25.3035653 L16.9136064,25.1394006 C15.9709313,24.3706584 14.5812674,24.4249 13.7025781,25.3035653 C12.8238889,26.1822305 12.7696473,27.5718705 13.5385094,28.5146176 L13.7025781,28.6972629 L23.3029262,38.2975389 L23.4855714,38.4617036 C24.4283185,39.2304457 25.8179585,39.1762042 26.6966237,38.2975389 L36.2968998,28.6972629 C37.2343667,27.7600359 37.2343667,26.2407922 36.2968998,25.3035653 C35.3596728,24.3660983 33.8404292,24.3660983 32.9032022,25.3035653 L27.399844,30.8066835 L27.399844,14.400069 C27.399844,13.0745589 26.3253331,12 24.999775,12 Z"
      ></path>
    </svg>
  );
}

/** The first screen: the pitch, the desktop with the app window and dock, and the phone. */
export function Hero() {
  const section = useRef<HTMLElement>(null);
  const art = useRef<HTMLDivElement>(null);

  useMountEffect(() => {
    const element = section.current;
    if (element === null) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onResize = () => {
      if (timer === undefined) element.setAttribute("data-resizing", "");
      clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        element.removeAttribute("data-resizing");
      }, 150);
    };
    addEventListener("resize", onResize);
    return () => {
      clearTimeout(timer);
      removeEventListener("resize", onResize);
    };
  });

  useMountEffect(() => {
    const element = art.current;
    if (element === null) return;
    element.dataset["mounted"] = "";
    let cancelled = false;
    let stopWarming = () => {};
    const stills = [
      ...element.querySelectorAll<HTMLImageElement>(".hero-window-still, .hero-phone img"),
    ];
    const decoded = Promise.all(stills.map((img) => img.decode().catch(() => {}))).then(() => {});
    const loaded = (
      document.readyState === "complete"
        ? Promise.resolve()
        : new Promise<void>((done) => addEventListener("load", () => done(), { once: true }))
    ).then(() => new Promise<void>((done) => setTimeout(done, 4000)));
    const ready = Promise.race([decoded, loaded]);
    void ready
      .then(() => idle(1500))
      .then(() => {
        if (!cancelled) requestAnimationFrame(() => element.removeAttribute("data-entering"));
      });
    void ready
      .then(() => idle(2000))
      .then(() => {
        if (!cancelled) stopWarming = warmLazyImages();
      });
    return () => {
      cancelled = true;
      stopWarming();
    };
  });

  return (
    <section
      ref={section}
      className="masthead showcase hero-cards rs"
      style={{
        "--phone-card": "0.34",
        "--window-x": "9",
        "--window-w": "1.3",
        "--phone-h": "0.77",
        "--window-max": "1130px",
        "--pane-spring":
          "linear(0.0000, 0.0229, 0.0788, 0.1532, 0.2361, 0.3208, 0.4030, 0.4802, 0.5509, 0.6146, 0.6711, 0.7207, 0.7638, 0.8010, 0.8329, 0.8601, 0.8832, 0.9027, 0.9192, 0.9329, 0.9445, 0.9541, 0.9621, 0.9688, 0.9743, 0.9789, 0.9827, 0.9858, 0.9884, 0.9905, 0.9922, 0.9936, 0.9948, 0.9958, 0.9965, 0.9972, 0.9977, 0.9981, 0.9985, 0.9988, 0.9990)",
        "--pane-spring-ms": "292ms",
      }}
    >
      <div
        className="pitch rs"
        data-hero-card="pitch"
        data-block-title="Meet Nyte"
        style={{
          "--slot-x": "0px",
          "--slot-w": "var(--hero-side)",
          "--slot-x2": "0px",
          "--slot-w2": "var(--hero-side)",
        }}
      >
        <span className="mark rs">
          <img
            src={`${assets}/Icon.webp`}
            srcSet={`${assets}/Icon.webp 1x, ${assets}/Icon@2x.webp 2x, ${assets}/Icon@3x.webp 3x`}
            width="122"
            height="122"
            alt="Nyte"
            fetchPriority="high"
            className="rs"
          />
        </span>{" "}
        <h1 className="rs">
          {"Meet Nyte. "}
          <span className="rs">Every coding agent, in one app.</span>
        </h1>{" "}
        <div className="cta rs">
          <a className="button large download rs" href={downloadUrl}>
            <DownloadGlyph />
            <span className="label rs">Download</span>
          </a>{" "}
          <a className="button large secondary rs" href="/docs">
            Docs
          </a>
        </div>{" "}
        <ul className="platforms rs">
          <li className="rs">
            <a href={downloadUrl} title="macOS" className="rs">
              <svg viewBox="0 0 20 20" fillRule="evenodd" aria-hidden="true" className="rs">
                <g transform="translate(-0.8512, -0.6498)" fill="currentColor">
                  <path
                    d="M14.3789063,2.04980469 C16.0224609,2.04980469 17.296875,2.515625 18.1494141,3.359375 C19.0195313,4.22949219 19.4677734,5.49511719 19.4677734,7.13867188 L19.4677734,14.1787109 C19.4677734,15.8222656 19.0195313,17.0966797 18.1494141,17.9580078 C17.3056641,18.7929688 16.0224609,19.2675781 14.3789063,19.2675781 L7.33007812,19.2675781 C5.68652344,19.2675781 4.41210937,18.8017578 3.55957031,17.9580078 C2.68945312,17.0966797 2.24121094,15.8222656 2.24121094,14.1787109 L2.24121094,7.13867188 C2.24121094,5.49511719 2.69824219,4.22070313 3.55957031,3.359375 C4.41210937,2.52441406 5.68652344,2.04980469 7.33007812,2.04980469 Z M13.2626953,3.46484375 C11.4697266,3.61425781 10.7666016,5.8203125 10.1953125,10.5576172 C10.1074219,11.2783203 10.4326172,11.6474609 11.0654297,11.6474609 L12.1992187,11.6474609 C12.2607422,12.9042969 12.3310547,13.9414062 12.4189453,14.7851562 C13.3769531,14.5478516 14.2558594,14.0996094 14.9677734,13.4931641 C15.1875,13.3085937 15.4863281,13.3085937 15.6796875,13.5283203 C15.8291016,13.7041016 15.8554688,14.0205078 15.6181641,14.2402344 C14.7832031,14.9873047 13.6845703,15.4970703 12.5595703,15.7519531 C12.8232422,17.2636719 13.2978516,17.8525391 14.2646484,17.8525391 L14.4052734,17.8525391 C15.5917969,17.8525391 16.5146484,17.5185547 17.1123047,16.9296875 C17.7275391,16.3144531 18.0615234,15.4091797 18.0615234,14.2138672 L18.0615234,7.10351563 C18.0615234,5.90820312 17.7275391,5.00292969 17.1123047,4.38769531 C16.5058594,3.79003906 15.5917969,3.46484375 14.4052734,3.46484375 Z M6.03808594,13.5283203 C5.88867187,13.7041016 5.85351562,14.0205078 6.09082031,14.2402344 C7.35644531,15.3564453 9.20214844,15.9541016 10.8544922,15.9541016 C11.0478516,15.9541016 11.2412109,15.9453125 11.4345703,15.9277344 C11.6806641,17.2285156 11.2148437,14.3720703 11.2851562,14.9609375 C11.1445312,14.9697266 11.0039062,14.9785156 10.8544922,14.9785156 C9.31640625,14.9785156 7.82226562,14.4072266 6.75,13.4931641 C6.52148437,13.3085938 6.22265625,13.3085938 6.03808594,13.5283203 Z M7.1015625,7.11230469 C6.82910156,7.11230469 6.609375,7.32324219 6.609375,7.59570312 L6.609375,8.93164062 C6.609375,9.20410156 6.82910156,9.41503906 7.1015625,9.41503906 C7.37402344,9.41503906 7.58496094,9.20410156 7.58496094,8.93164062 L7.58496094,7.59570312 C7.58496094,7.32324219 7.37402344,7.11230469 7.1015625,7.11230469 Z M14.5722656,7.11230469 C14.8447266,7.11230469 15.0556641,7.32324219 15.0556641,7.59570312 L15.0556641,8.93164062 C15.0556641,9.20410156 14.8447266,9.41503906 14.5722656,9.41503906 C14.2998047,9.41503906 14.0800781,9.20410156 14.0800781,8.93164062 L14.0800781,7.59570312 C14.0800781,7.32324219 14.2998047,7.11230469 14.5722656,7.11230469 Z"
                    fillRule="nonzero"
                  ></path>
                </g>
              </svg>
              <span className="sr-only rs">macOS</span>
            </a>
          </li>
          <li className="rs">
            <a href="/docs/remote-access" title="iPhone" className="rs">
              <svg viewBox="0 0 14 20" fillRule="evenodd" aria-hidden="true" className="rs">
                <path
                  d="M3.6,0.5 L10.4,0.5 C11.84,0.5 13,1.66 13,3.1 L13,16.9 C13,18.34 11.84,19.5 10.4,19.5 L3.6,19.5 C2.16,19.5 1,18.34 1,16.9 L1,3.1 C1,1.66 2.16,0.5 3.6,0.5 Z M3.8,1.9 C3.03,1.9 2.4,2.53 2.4,3.3 L2.4,16.7 C2.4,17.47 3.03,18.1 3.8,18.1 L10.2,18.1 C10.97,18.1 11.6,17.47 11.6,16.7 L11.6,3.3 C11.6,2.53 10.97,1.9 10.2,1.9 Z M5.7,3 L8.3,3 C8.63,3 8.9,3.27 8.9,3.6 C8.9,3.93 8.63,4.2 8.3,4.2 L5.7,4.2 C5.37,4.2 5.1,3.93 5.1,3.6 C5.1,3.27 5.37,3 5.7,3 Z"
                  fill="currentColor"
                ></path>
              </svg>
              <span className="sr-only rs">iPhone</span>
            </a>
          </li>
          <li className="rs">
            <a href="/docs#terminal" title="Terminal" className="rs">
              <svg viewBox="0 0 22 20" fillRule="evenodd" aria-hidden="true" className="rs">
                <path
                  d="M4.2,2 L17.8,2 C19.570,2 21,3.430 21,5.2 L21,14.8 C21,16.570 19.570,18 17.8,18 L4.2,18 C2.430,18 1,16.570 1,14.8 L1,5.2 C1,3.430 2.430,2 4.2,2 Z M4.2,3.5 C3.261,3.5 2.5,4.261 2.5,5.2 L2.5,14.8 C2.5,15.739 3.261,16.5 4.2,16.5 L17.8,16.5 C18.739,16.5 19.5,15.739 19.5,14.8 L19.5,5.2 C19.5,4.261 18.739,3.5 17.8,3.5 Z"
                  fill="currentColor"
                ></path>
                <path
                  d="M5.6,7 L8.6,9.6 L5.6,12.2 M10.4,12.6 L15.6,12.6"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                ></path>
              </svg>
              <span className="sr-only rs">Terminal</span>
            </a>
          </li>
          <li className="rs">
            <a href="/docs#terminal" title="Linux" className="rs">
              <svg viewBox="0 0 19 20" fillRule="evenodd" aria-hidden="true" className="rs">
                <path
                  d="M2.9220972,18.923984 C3.97689005,19.0499582 5.16203798,19.7332569 6.15385564,19.8538978 C7.15098273,19.9798006 7.45954928,19.1748371 7.45954928,19.1748371 C7.45954928,19.1748371 8.58165059,18.923984 9.76132242,18.8951035 C10.9421609,18.8620087 12.0599289,19.1406948 12.0599289,19.1406948 C12.0599289,19.1406948 12.2766874,19.6371393 12.6813239,19.8538978 C13.0859603,20.0748467 13.957137,20.104751 14.5154854,19.5164984 C15.0749289,18.923984 16.5675005,18.1776386 17.4055825,17.7110984 C18.2490216,17.2434867 18.0942145,16.5303313 17.5646991,16.3135728 C17.0351598,16.0968858 16.6017143,15.7552245 16.6347852,15.0996635 C16.6636181,14.4495071 16.1671735,14.0160615 16.1671735,14.0160615 C16.1671735,14.0160615 16.6017143,12.5854413 16.1970778,11.4003648 C15.7924414,10.220693 14.457891,8.32348486 13.4319311,6.89712645 C12.4059711,5.46653002 13.2770764,3.81491327 12.3429721,1.70418473 C11.4087726,-0.40971042 8.98635848,-0.284760015 7.68064103,0.616249552 C6.37492357,1.51733055 6.77525058,3.75186665 6.83822577,4.81206418 C6.90120097,5.86685703 6.86705865,6.62165462 6.7464177,6.89288843 C6.62577675,7.16831264 5.78343292,8.16870159 5.22401319,9.00678358 C4.66566488,9.84912741 4.26095699,11.5883142 3.85205869,12.305779 C3.45168407,13.0189821 3.73144155,13.6691384 3.73144155,13.6691384 C3.73144155,13.6691384 3.4517555,13.7651846 3.23073518,14.2328676 C3.0139767,14.6951698 2.58050736,14.9161187 1.80006732,15.0667116 C1.02496053,15.2257567 1.02496053,15.7254393 1.21181471,16.2848828 C1.3996927,16.8432311 1.21181471,17.1560595 0.995056236,17.8692625 C0.778345376,18.5823465 1.86304252,18.7990335 2.9220972,18.923984 Z M13.8185678,15.8270329 C14.4902953,16.0975286 15.2918779,15.7427247 15.6000396,15.4539436 C15.8743448,15.1748289 15.8919874,14.7301217 15.8916779,14.733455 C15.916868,14.7553118 15.9739147,14.9593323 15.9394152,15.2262567 C15.918106,15.6739877 16.1042698,16.266526 16.5594292,16.5229267 C16.9850416,16.7290901 17.3132507,16.9899907 17.1534675,16.9717767 C16.9276615,17.1938684 15.2865684,17.8536437 14.7507197,18.4060874 C14.2990364,18.9027462 13.6566418,19.2600263 13.4327644,19.157385 C13.1533164,19.0750292 12.8367262,18.6452741 12.9887476,17.9310711 C13.1610544,17.1520834 13.3099568,16.3057158 13.2849572,15.7836765 C13.2243629,15.3213266 13.2382675,14.563791 13.2206249,14.6950746 C13.2168392,14.6640751 13.4176932,14.5017681 13.4276216,14.5123632 C13.4466927,14.4928873 13.1035077,15.4474913 13.8185678,15.8270329 Z M10.2909093,2.66604194 C10.780973,2.66366957 11.1937998,3.15949506 11.1942045,3.78603278 C11.1964426,4.22119256 11.0437545,4.64130497 10.7211406,4.84087325 C10.6410704,4.80780234 10.557786,4.77039817 10.4659779,4.73192259 C10.6520464,4.64487634 10.8501624,4.42214177 10.8523528,4.11486091 C10.8524956,3.72679562 10.613928,3.39053903 10.2833618,3.3868248 C9.95974786,3.39101521 9.71789454,3.72612896 9.71756121,4.11486091 C9.71818025,4.26223953 9.8127978,4.3855233 9.86591601,4.48640266 C9.69937102,4.41911801 9.54882578,4.36152368 9.42818483,4.31561964 C9.36435251,4.15338411 9.38818546,3.96588708 9.38859022,3.7861042 C9.38909021,3.15947125 9.80077418,2.66366957 10.2909093,2.66604194 Z M8.94752576,4.76073165 C9.17749832,4.79880248 9.90701059,5.11122611 10.179792,5.21051026 C10.4446688,5.28258055 10.6799031,5.50036282 10.6336658,5.50695795 C10.6370467,5.58348055 10.5510957,5.5903614 10.1569352,5.82088156 C9.80917881,6.03618768 8.99226315,6.52315618 8.81114697,6.53763214 C8.62612608,6.56532218 8.51741351,6.46094287 8.23510845,6.27661245 C7.95235102,6.14701926 7.55004785,5.61812286 7.62042769,5.66109837 C7.57764265,5.69364548 8.00423115,5.36769825 8.17208564,5.21522447 C8.32713081,5.0544413 8.79812336,4.70892295 8.94752576,4.76073165 Z M7.81823409,2.83828585 C8.19927569,2.83373831 8.53703225,3.30761177 8.53650845,3.91098318 C8.53660369,4.0182672 8.56893651,4.12652739 8.54850826,4.23231144 C8.44650987,4.26414427 8.3164405,4.28045353 8.209466,4.37323778 C8.16122867,4.4141657 8.14303848,4.48706931 8.1022296,4.52806867 C8.16739524,4.40702296 8.23996552,4.22904958 8.20860887,4.02848133 C8.14734793,3.6822487 7.9163754,3.41099109 7.65311765,3.44472865 C7.39019324,3.49472786 7.26031434,3.82624643 7.314623,4.17674089 C7.37836009,4.53021149 7.59983278,4.80420716 7.87492367,4.76416017 C7.89637571,4.75704124 7.88635206,4.71249432 7.90147087,4.70742297 C7.79366305,4.81206418 7.69325987,4.90387225 7.58864248,4.97860916 C7.28002831,4.83056388 7.10286445,4.39247557 7.10419029,3.91098318 C7.10393586,3.30292137 7.43600204,2.83390497 7.81823409,2.83828585 Z M5.63538764,10.9732763 C6.09249947,10.2345499 6.39025666,8.72878798 6.76451265,8.32322296 C7.25469538,7.75525575 7.39600267,6.62974973 7.24279081,6.17973303 C7.26324286,6.15709053 7.9699936,7.46802219 8.87945541,7.2970487 C9.52270715,7.04476698 11.2226565,6.06742528 11.0342785,6.16904273 C11.1470624,6.21647055 13.0931269,10.4410228 13.2390294,11.6453609 C13.4226217,12.8931269 13.3056473,13.9110156 13.3026712,13.9200631 C13.3367897,13.9570149 12.5862301,13.4383564 12.3112821,14.1262741 C12.211617,14.5769812 12.2170693,16.2601689 12.2153551,16.1270996 C12.3136392,15.9985778 11.2901316,17.3903653 9.92158179,17.5557913 C8.49253295,17.7778354 7.64511778,17.5947193 7.81087706,17.6297425 C7.62871328,17.4211268 7.12298318,17.1315599 6.87117763,16.8431597 C6.81965464,16.8583023 7.68128387,16.9353011 7.61921343,16.0660767 C7.42935928,15.2121379 5.5348178,14.3748654 5.27434573,13.657972 C4.96187448,12.953245 5.22520365,11.5934332 5.63538764,10.9732763 Z M1.96944559,15.8104617 C1.86463773,15.7453199 2.83128911,15.6037507 3.29628176,15.3843256 C3.76294105,15.0638069 3.85615387,14.3954127 4.03946049,14.3431278 C4.02846067,14.2165346 4.67185526,14.7220028 4.85137623,15.0780447 C5.07080133,15.4137537 5.90328817,16.8954208 6.28573451,17.3115094 C6.62601484,17.6686705 6.89524868,18.1337822 6.81010717,18.4583008 C6.76729832,18.7822243 6.23714004,19.140671 6.29537721,19.0961003 C6.04952395,19.2069081 4.62730834,18.6868925 4.06779338,18.4237061 C3.43492243,18.1798767 1.83028113,18.0246648 1.82620976,17.9263092 C1.73021128,17.9257854 1.92658913,17.4058413 2.04694437,16.8898733 C2.11649089,16.3336916 1.89932766,16.0103633 1.96944559,15.8104617 Z"
                  fill="currentColor"
                ></path>
              </svg>
              <span className="sr-only rs">Linux</span>
            </a>
          </li>
        </ul>
      </div>{" "}
      <div ref={art} className="hero-art rs" suppressHydrationWarning>
        <div
          className="hero-backdrop rs"
          data-hero-card="window"
          data-block-title="Nyte"
          style={{
            "--slot-x": "calc(var(--hero-side) + var(--pane-gap))",
            "--slot-w": "var(--hero-mid)",
            "--slot-x2": "calc(var(--hero-w) - var(--hero-wide))",
            "--slot-w2": "var(--hero-wide)",
          }}
        >
          <Wallpaper />{" "}
          <div className="hero-window rs">
            <span className="hero-window-shadow rs" aria-hidden="true"></span>{" "}
            <picture className="rs">
              {windowSources.map(({ key, ...source }) => (
                <source key={key} {...source} sizes={windowSizes} className="rs" />
              ))}{" "}
              <img
                className="hero-window-still rs"
                src={`${assets}/hero-window.webp`}
                srcSet={`${assets}/hero-window.webp 1060w, ${assets}/hero-window@2x.webp 2120w`}
                sizes={windowSizes}
                alt="Nyte on a Mac: one chat building a bakery's website and another writing its tests, with the site open in the Browser panel."
                width="1060"
                height="751"
                fetchPriority="high"
                decoding="sync"
              />
            </picture>{" "}
            <div className="hero-window-live rs" aria-hidden="true" inert></div>
          </div>{" "}
          <div className="hero-dock rs" aria-hidden="true">
            {dockApps.map((app) => (
              <span
                key={app.name}
                className={`dock-app rs${app.running ? " running" : ""}${app.name === "nyte" ? " own" : ""}`}
                style={{ "--x": app.x }}
              >
                <img
                  src={app.src}
                  alt=""
                  width="51"
                  height="51"
                  fetchPriority="low"
                  className="rs"
                />
              </span>
            ))}{" "}
            <span className="dock-divider rs"></span>{" "}
            <span className="dock-app trash rs" style={{ "--x": "343.7" }}>
              <img
                src={`${assets}/dock-trash.webp`}
                alt=""
                width="48"
                height="52"
                fetchPriority="low"
                className="rs"
              />
            </span>
          </div>{" "}
          <ScreenOverlay />
        </div>{" "}
        <div
          className="hero-phone-card rs"
          data-hero-card="phone"
          data-block-title="Nyte on iPhone"
          style={{
            "--slot-x": "calc(var(--hero-w) - var(--hero-phone-w))",
            "--slot-w": "var(--hero-phone-w)",
            "--slot-x2": "calc(var(--hero-w) - var(--hero-phone-w))",
            "--slot-w2": "var(--hero-phone-w)",
          }}
        >
          <Wallpaper />{" "}
          <div
            className="hero-phone rs"
            inert
            style={{
              "--screen-x": "0.07593421052631578",
              "--screen-y": "0.030921052631578946",
              "--screen-w": "0.846828947368421",
              "--screen-h": "0.9223684210526316",
            }}
          >
            {" "}
            <div className="device iphone rs-device" style={{ aspectRatio: "190 / 380" }}>
              <picture className="rs-device">
                <source
                  sizes={phoneSizes}
                  srcSet={`${assets}/HeroPhoneLiveDark.webp 190w, ${assets}/HeroPhoneLiveDark@2x.webp 380w, ${assets}/HeroPhoneLiveDark@4x.webp 760w`}
                  media="(prefers-color-scheme: dark)"
                />{" "}
                <img
                  src={`${assets}/HeroPhoneLive.webp`}
                  sizes={phoneSizes}
                  srcSet={`${assets}/HeroPhoneLive.webp 190w, ${assets}/HeroPhoneLive@2x.webp 380w, ${assets}/HeroPhoneLive@4x.webp 760w`}
                  alt="Nyte on iPhone, with the same chats working."
                  width="190"
                  height="380"
                  fetchPriority="high"
                  decoding="sync"
                  className="rs-device"
                />
              </picture>{" "}
            </div>
          </div>{" "}
          <ScreenOverlay />
        </div>{" "}
        <script dangerouslySetInnerHTML={{ __html: entranceScript }} />
      </div>
    </section>
  );
}

function Wallpaper() {
  return (
    <picture className="rs">
      <source
        srcSet={`${assets}/wallpaper-dark.webp`}
        media="(prefers-color-scheme: dark)"
        className="rs"
      />{" "}
      <img
        className="hero-wallpaper rs"
        src={`${assets}/wallpaper-light.webp`}
        alt=""
        width="1512"
        height="982"
        fetchPriority="high"
        decoding="sync"
      />
    </picture>
  );
}
