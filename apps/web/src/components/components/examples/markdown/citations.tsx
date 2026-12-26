import { FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Markdown } from "@nyte-ai/ui/markdown";
import type { MarkdownFile } from "@nyte-ai/ui/markdown";
import { create, props } from "@stylexjs/stylex";

const FILES = new Set(["src/app.tsx", "src/routes/index.tsx"]);

const REPLY = "I changed `src/app.tsx` and `src/routes/index.tsx`, and left `package.json` alone.";

function citeFile(target: string): MarkdownFile | undefined {
  return FILES.has(target) ? { kind: "file", path: target, title: target } : undefined;
}

export function Component() {
  return (
    <div {...props(styles.root)}>
      <FileTypeIconSprite />
      <Markdown citeFile={citeFile} onOpenFile={() => {}}>
        {REPLY}
      </Markdown>
    </div>
  );
}

const styles = create({ root: { width: "100%", maxWidth: 560 } });
