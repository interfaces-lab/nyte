import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";

import { Button } from "../button.tsx";
import { hairline } from "../styles/hairline.stylex.ts";
import { radius, space } from "../styles/schema.stylex.ts";
import { text } from "../styles/text.stylex.ts";
import { role, type } from "../styles/vars.stylex.ts";
import { surfaceTheme } from "../surface-theme.ts";
import { useMountEffect } from "../use-mount-effect.ts";
import { CodeBlock } from "./code-block.tsx";
import { loadDeferred, useDeferred } from "./deferred.ts";

const styles = create({
  figure: {
    boxSizing: "border-box",
    width: "100%",
    marginBlock: space.s2_5,
    marginInline: 0,
    overflow: "clip",
    borderRadius: radius.control,
    backgroundColor: role.bgMutedTranslucent,
  },
  toolbar: {
    display: "flex",
    alignItems: "center",
    paddingInline: space.s2,
  },
  viewport: {
    boxSizing: "border-box",
    width: "100%",
    maxHeight: 420,
    padding: space.s3,
    overflow: "auto",
  },
  pending: {
    display: "flex",
    alignItems: "center",
    minHeight: 96,
    color: role.contentSecondary,
    fontFamily: type.fontSans,
  },
  diagram: {
    display: "flex",
    justifyContent: "center",
    width: "max-content",
    minWidth: "100%",
    color: role.contentPrimary,
    lineHeight: 0,
  },
});

/**
 * A Mermaid diagram drawn from its source, with a button that shows the source instead. The
 * renderer loads the first time a diagram mounts. A diagram it can't draw, or one too large to
 * draw quickly, shows as a code block.
 */
export function MermaidDiagram({ source }: { readonly source: string }): ReactElement {
  const mermaid = useDeferred("mermaid");

  useMountEffect(() => {
    void loadDeferred("mermaid").catch(() => undefined);
  });

  const [sourceVisible, setSourceVisible] = useState(false);
  const rendered =
    mermaid === undefined || mermaid === "failed" ? undefined : mermaid.renderDiagram(source);

  if (mermaid === "failed" || rendered?.kind === "source") {
    return <CodeBlock code={source} language="mermaid" />;
  }

  return (
    <figure aria-label="Mermaid diagram" {...props(styles.figure, hairline.ring)}>
      <figcaption {...props(styles.toolbar)}>
        <Button
          size="sm"
          aria-expanded={sourceVisible}
          onClick={() => setSourceVisible((visible) => !visible)}
        >
          {sourceVisible ? "Show Diagram" : "Show Source"}
        </Button>
      </figcaption>
      {sourceVisible ? (
        <CodeBlock code={source} language="mermaid" />
      ) : (
        <div data-nyte-scrollport {...props(styles.viewport)}>
          {rendered === undefined ? (
            <div role="status" {...props(text.sm, styles.pending)}>
              Rendering diagram…
            </div>
          ) : (
            <div
              {...props(surfaceTheme.blue, styles.diagram)}
              dangerouslySetInnerHTML={{ __html: rendered.svg }}
            />
          )}
        </div>
      )}
    </figure>
  );
}
