import { useState } from "react";
import { DownloadGlyph, downloadUrl } from "./hero";

const assets = "/landing/hero";

/** The download line above the footer. Docs steps aside while Download grows under the pointer or focus. */
export function Closing() {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  return (
    <section className="signup rs">
      <span className="mark rs">
        <img
          src={`${assets}/Icon.webp`}
          srcSet={`${assets}/Icon.webp 1x, ${assets}/Icon@2x.webp 2x, ${assets}/Icon@3x.webp 3x`}
          width="122"
          height="122"
          alt=""
          className="rs"
        />
      </span>{" "}
      <h2 className="rs">We build Nyte in Nyte. Your turn.</h2>{" "}
      <div className="cta rs">
        <a
          className={`button large secondary rs${hovered || focused ? " aside" : ""}`}
          href="/docs"
        >
          Docs
        </a>{" "}
        <a
          className="button large download rs"
          href={downloadUrl}
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          onFocus={(event) => setFocused(event.currentTarget.matches(":focus-visible"))}
          onBlur={() => setFocused(false)}
        >
          <DownloadGlyph />
          <span className="label rs">Download</span>
        </a>
      </div>
    </section>
  );
}
