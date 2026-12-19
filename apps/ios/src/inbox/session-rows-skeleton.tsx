import { css, html } from "react-strict-dom";
import { SectionHeaderPlaceholder } from "./section-header.tsx";
import { SessionRowPlaceholder } from "./session-row.tsx";

const SECTIONS = [
  [
    "first",
    [
      ["62%", "38%"],
      ["48%", "52%"],
      ["70%", "34%"],
    ],
  ],
  [
    "second",
    [
      ["56%", "44%"],
      ["42%", "30%"],
    ],
  ],
] as const;

/** The inbox while its first page loads, drawn with the list's own header and row frames. */
export function SessionRowsSkeleton() {
  return (
    <html.div style={styles.list} aria-hidden>
      {SECTIONS.map(([section, rows]) => (
        <html.div key={section} style={styles.section}>
          <SectionHeaderPlaceholder first={section === "first"} />
          {rows.map(([title, detail], index) => (
            <SessionRowPlaceholder
              key={title}
              title={title}
              detail={detail}
              last={index === rows.length - 1}
            />
          ))}
        </html.div>
      ))}
    </html.div>
  );
}

const styles = css.create({
  list: { display: "flex", flexDirection: "column" },
  section: { display: "flex", flexDirection: "column" },
});
