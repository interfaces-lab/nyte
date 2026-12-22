const base = "/landing/cards";

function WindowShot({ name, alt }: { readonly name: string; readonly alt: string }) {
  return (
    <div className="twin-shot rs-twin still shot" style={{ aspectRatio: "900 / 620" }}>
      <picture className="snapshot rs-twin" style={{ left: "0%", top: "0%", width: "100%" }}>
        <source srcSet={`${base}/${name}-dark@2x.webp`} media="(prefers-color-scheme: dark)" />{" "}
        <img
          src={`${base}/${name}@2x.webp`}
          alt={alt}
          width="900"
          height="620"
          loading="lazy"
          decoding="async"
          className="rs-twin"
        />
      </picture>
    </div>
  );
}

/** The sidebar and panes cards. */
export function Parts() {
  return (
    <div className="pair-row rs">
      <section className="pair-card rs" aria-labelledby="sidebar-title">
        <div className="pair-visual rs">
          <div className="sidebar-crop rs">
            <div className="sidebar-window rs">
              <WindowShot
                name="sidebar"
                alt="Nyte's sidebar grouped by status: one chat needs attention, five are working"
              />
            </div>
          </div>
        </div>{" "}
        <div className="clients-copy rs">
          <h2 id="sidebar-title" className="rs">
            Every agent, at a glance.
          </h2>{" "}
          <p className="rs">
            Group your chats into needs attention, working and done, and the bell gathers every
            question an agent is waiting on.
          </p>
        </div>
      </section>{" "}
      <section className="pair-card rs" aria-labelledby="panes-title">
        <div className="pair-visual rs">
          <div className="panes-window rs">
            <WindowShot
              name="panes"
              alt="Six chats in Nyte's panes, each on its own model, three across and two down"
            />
          </div>
        </div>{" "}
        <div className="clients-copy rs">
          <h2 id="panes-title" className="rs">
            Panes that keep up.
          </h2>{" "}
          <p className="rs">
            Split a pane right or down, drag a chat into it, and watch six agents work at once, each
            on the model you picked for it.
          </p>
        </div>
      </section>
    </div>
  );
}
