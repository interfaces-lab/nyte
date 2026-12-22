import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useCallback, useRef, useState } from "react";
import { githubUrl } from "~/lib/shared";
import { downloadUrl } from "./hero";

const links = [
  { href: `${githubUrl}/blob/main/CHANGELOG.md`, label: "Changelog" },
  { href: githubUrl, label: "GitHub", arrow: true },
  { href: "/docs", label: "Docs" },
] as const;

function NyteGlyph() {
  return (
    <svg viewBox="33 33 959 959" aria-hidden="true" className="rs-nav" fill="currentColor">
      <path d="M337.582 469.626A134.447 134.447 0 1 1 449.341 357.866A83.093 83.093 0 1 0 337.582 469.626Z" />
      <path d="M501.965 327.015A171.019 171.019 0 1 1 644.125 469.176A105.696 105.696 0 1 0 501.965 327.015Z" />
      <path d="M644.125 554.824A171.019 171.019 0 1 1 501.965 696.985A105.696 105.696 0 1 0 644.125 554.824Z" />
      <path d="M449.341 666.134A134.447 134.447 0 1 1 337.582 554.374A83.093 83.093 0 1 0 449.341 666.134Z" />
    </svg>
  );
}

function Brand() {
  return (
    <a className="brand rs-nav" href="/" aria-label="Nyte">
      <span className="mark rs-nav">
        <NyteGlyph />
      </span>{" "}
      <span>Nyte</span>
    </a>
  );
}

function Arrow() {
  return (
    <span className="arrow rs-nav" aria-hidden="true">
      {"\u2197"}
    </span>
  );
}

/**
 * The bar that floats in once the hero's icon scrolls away: the mark, the links and the download
 * button. Below 40rem the links fold into a menu that covers the page; opening it makes the rest of
 * the page inert, and Escape, a link or a wider window closes it.
 */
export function Nav() {
  const header = useRef<HTMLElement>(null);
  const [past, setPast] = useState(false);
  const [open, setOpen] = useState(false);
  const [barHeight, setBarHeight] = useState(0);
  const isOpen = useRef(false);
  const quieted = useRef<HTMLElement[]>([]);

  const setMenu = useCallback((next: boolean) => {
    if (next === isOpen.current) return;
    isOpen.current = next;
    setOpen(next);
    if (next) {
      for (
        let node = header.current;
        node?.parentElement && node !== document.body;
        node = node.parentElement
      ) {
        for (const sibling of node.parentElement.children) {
          if (sibling === node || !(sibling instanceof HTMLElement) || sibling.inert) continue;
          sibling.inert = true;
          quieted.current.push(sibling);
        }
      }
    } else {
      for (const element of quieted.current) element.inert = false;
      quieted.current = [];
    }
  }, []);

  useMountEffect(() => {
    const target = () => {
      const mark = document.querySelector<HTMLElement>("main .masthead .mark");
      return mark?.offsetHeight ? mark : document.querySelector("main .masthead");
    };
    let frame = 0;
    const update = () => {
      frame ||= requestAnimationFrame(() => {
        frame = 0;
        const element = target();
        setPast(element === null || element.getBoundingClientRect().bottom <= 0);
      });
    };
    update();
    addEventListener("scroll", update, { passive: true });
    addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      removeEventListener("scroll", update);
      removeEventListener("resize", update);
    };
  });

  useMountEffect(() => {
    const element = header.current;
    if (element === null) return;
    const observer = new ResizeObserver(() => setBarHeight(element.offsetHeight));
    observer.observe(element);
    return () => observer.disconnect();
  });

  useMountEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && isOpen.current) setMenu(false);
    };
    const wide = matchMedia("(width >= 40rem)");
    const onChange = () => {
      if (wide.matches) setMenu(false);
    };
    addEventListener("keydown", onKey);
    wide.addEventListener("change", onChange);
    return () => {
      removeEventListener("keydown", onKey);
      wide.removeEventListener("change", onChange);
      setMenu(false);
    };
  });

  const shown = past || open;
  return (
    <header
      ref={header}
      className={`rex-nav rs-nav float${shown ? " shown" : ""}`}
      inert={!shown}
      style={barHeight ? { "--bar-height": `${String(barHeight)}px` } : undefined}
    >
      <div className={`page-logo rs-nav${open ? " covered" : ""}`}>
        <Brand />
      </div>{" "}
      <nav className="links rs-nav">
        {links.map((link) => (
          <a key={link.label} className="link" href={link.href}>
            {link.label}
            {"arrow" in link ? <Arrow /> : null}
          </a>
        ))}{" "}
        <a className="download rs-nav" href={downloadUrl}>
          Download
        </a>
      </nav>{" "}
      <button
        type="button"
        className={`menu-toggle rs-nav${open ? " open" : ""}`}
        aria-label={open ? "Close menu" : "Open menu"}
        aria-expanded={open}
        aria-controls="rex-menu"
        onClick={() => setMenu(!open)}
      >
        <svg
          viewBox="0 0 20 20"
          width="20"
          height="20"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          aria-hidden="true"
        >
          <path className="bar-top rs-nav" d="M3.5 7.25h13"></path>
          <path className="bar-bottom rs-nav" d="M3.5 12.75h13"></path>
        </svg>
      </button>{" "}
      <div
        id="rex-menu"
        className={`menu rs-nav${open ? " open" : ""}`}
        role="dialog"
        aria-modal="true"
        aria-label="Menu"
        tabIndex={-1}
        inert={!open}
      >
        <div className="menu-scroll rs-nav">
          <nav className="menu-links rs-nav">
            {links.map((link) => (
              <a
                key={link.label}
                href={link.href}
                className="rs-nav"
                onClick={() => setMenu(false)}
              >
                {link.label}
                {"arrow" in link ? <Arrow /> : null}
              </a>
            ))}{" "}
            <a href={downloadUrl} className="rs-nav" onClick={() => setMenu(false)}>
              Download
            </a>
          </nav>
        </div>
      </div>{" "}
      <div
        className={`menu-logo rs-nav${open ? " open" : ""}${past ? "" : " fade"}`}
        inert={!open}
        style={{ "--logo-shift": "0px" }}
      >
        <Brand />
      </div>
    </header>
  );
}
