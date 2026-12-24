// The app parses markdown in WebAssembly, which Elyx can't run. This sets the same elements in the same styles.
import { proseStyles } from "@nyte-ai/ui/markdown";
import { props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";

function inline(text: string): ReactNode {
  return text.split("`").map((part, index) =>
    index % 2 === 1 ? (
      <code key={String(index)} {...props(proseStyles.inlineCode)}>
        {part}
      </code>
    ) : (
      part
    ),
  );
}

export function Prose({ markdown }: { readonly markdown: string }): ReactElement {
  return (
    <div {...props(proseStyles.root)}>
      {markdown.split("\n\n").map((block) =>
        block.startsWith("- ") ? (
          <ul key={block} {...props(proseStyles.list, proseStyles.unorderedList)}>
            {block.split("\n").map((line) => (
              <li key={line} {...props(proseStyles.listItem, proseStyles.rag)}>
                {inline(line.slice(2))}
              </li>
            ))}
          </ul>
        ) : (
          <p key={block} {...props(proseStyles.paragraph, proseStyles.rag)}>
            {inline(block)}
          </p>
        ),
      )}
    </div>
  );
}
