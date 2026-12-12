import { surfaceTheme } from "@nyte-ai/ui/surface-theme";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { create, props } from "@stylexjs/stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { loadDeferred, useDeferred } from "./lazy-modules.tsx";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { CodeBlock } from "./code-block.tsx";
import { MorphText } from "../shared/morph-text.tsx";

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

export function MermaidDiagram({ source }: { readonly source: string }): ReactElement {
  const mermaid = useDeferred("mermaid");

  useMountEffect(() => {
    void loadDeferred("mermaid").catch(() => undefined);
  });

  const [sourceVisible, setSourceVisible] = useState(false);
  const rendered =
    mermaid === undefined || mermaid === "failed" ? undefined : mermaid.renderDiagram(source);

  if (mermaid === "failed" || rendered?.kind === "source") {
    return <CodeBlock code={source} lang="mermaid" />;
  }

  return (
    <figure aria-label="Mermaid diagram" {...props(styles.figure, hairline.ring)}>
      <figcaption {...props(styles.toolbar)}>
        <Button
          size="sm"
          aria-expanded={sourceVisible}
          onClick={() => setSourceVisible((visible) => !visible)}
        >
          <MorphText text={sourceVisible ? "Show diagram" : "Show source"} />
        </Button>
      </figcaption>
      {sourceVisible ? (
        <CodeBlock code={source} lang="mermaid" />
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
