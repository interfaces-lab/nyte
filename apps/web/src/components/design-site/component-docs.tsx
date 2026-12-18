import { propType } from "@nyte-ai/ui/doc";
import type { ComponentDoc } from "@nyte-ai/ui/doc";
import type { ReactNode } from "react";

function Prose({ text }: { text: string }): ReactNode {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      // oxlint-disable-next-line react/no-array-index-key -- the pieces of one fixed sentence, known by their place
      <code key={index}>{part}</code>
    ) : (
      part
    ),
  );
}

/**
 * The usage, accessibility and props of the `@nyte-ai/ui` entries a page
 * shows, from their doc files. A page that shows more than one entry puts
 * each under its own title.
 */
export function ComponentDocs({ docs }: { docs: readonly ComponentDoc[] }) {
  return docs.map((doc) => <DocSections key={doc.title} doc={doc} titled={docs.length > 1} />);
}

function DocSections({ doc, titled }: { doc: ComponentDoc; titled: boolean }) {
  if (doc.status === "internal") return null;

  const Section = titled ? "h3" : "h2";
  const Part = titled ? "h4" : "h3";

  return (
    <>
      {titled ? <h2>{doc.title}</h2> : null}
      <Section>Usage</Section>
      <p>
        <Prose text={doc.summary} />
      </p>
      <ul>
        {[...doc.guidance.do, ...doc.guidance.dont].map((line) => (
          <li key={line}>
            <Prose text={line} />
          </li>
        ))}
      </ul>
      {doc.accessibility ? (
        <>
          <Section>Accessibility</Section>
          <ul>
            {doc.accessibility.map((line) => (
              <li key={line}>
                <Prose text={line} />
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Section>Props</Section>
      {Object.entries(doc.components).map(([name, part]) => (
        <section key={name}>
          <Part>
            <code>{name}</code>
          </Part>
          <p>
            <Prose text={part.summary} />
          </p>
          {part.props ? (
            <div className="doc-table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Prop</th>
                    <th>Type</th>
                    <th>Default</th>
                    <th>Description</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(part.props).map(([prop, about]) => (
                    <tr key={prop}>
                      <td>
                        <code>{prop}</code>
                        {about.required ? " (required)" : null}
                      </td>
                      <td>
                        <code>{propType(about)}</code>
                      </td>
                      <td>
                        {about.default === undefined ? null : (
                          <code>{JSON.stringify(about.default)}</code>
                        )}
                      </td>
                      <td>
                        <Prose text={about.description} />
                        {about.webOnly ? " Web only." : null}
                        {about.values
                          ? Object.entries(about.values).map(([value, meaning]) => (
                              <span key={value} className="doc-prop-value">
                                <code>{JSON.stringify(value)}</code> <Prose text={meaning} />
                              </span>
                            ))
                          : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </section>
      ))}
    </>
  );
}
