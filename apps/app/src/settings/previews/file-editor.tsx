import { CodeView, EditProvider } from "@nyte-ai/ui/diffs/react";
import type { CodeViewItem } from "@nyte-ai/ui/diffs/react";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { diffStyles } from "../../diff/diff.stylex.ts";
import { preferences, useSetting } from "../../preferences/index.ts";
import { useAppearance } from "../../preferences/appearance-store.ts";
import { diffView } from "../../theme/schema.stylex.ts";
import { createEditor } from "../../editor/file-code-view.tsx";
import { editorViewOptions } from "../../editor/editor-view-options.ts";
import { styles as editorStyles } from "../../editor/file-editor.tsx";
import { viewerStyles } from "../../components/file-viewers.tsx";

const PATH = "src/format-bytes.ts";

const CONTENTS = `/** A byte count for the status bar, such as 1.2 MB. */
export function formatBytes(bytes: number): string {
  if (bytes < 1024) return \`\${String(bytes)} B\`;
  const units = ["KB", "MB", "GB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length);
  return \`\${(bytes / 1024 ** exponent).toFixed(1)} \${units[exponent - 1]}\`;
}`;

const BLAME = `Ada Lovelace · ${new Date(Date.UTC(2026, 0, 12, 9, 30)).toLocaleDateString()} · 4f1c2a9`;

const ITEMS: readonly CodeViewItem<undefined>[] = [
  {
    id: PATH,
    type: "file",
    edit: true,
    file: { name: PATH, contents: CONTENTS, cacheKey: PATH },
  },
];

export function FileEditorPreview(): ReactElement {
  const theme = useAppearance().theme;
  const lineNumbers = useSetting(preferences.fileLineNumbers);
  const wordWrap = useSetting(preferences.fileWordWrap);
  const gitBlame = useSetting(preferences.fileGitBlame);
  const codeFontSize = useSetting(preferences.codeFontSize);

  return (
    <div {...props(styles.frame(wordWrap ? LINES + 1 : LINES, gitBlame))}>
      <div {...props(viewerStyles.root)}>
        <EditProvider createEditor={createEditor}>
          <CodeView
            initialItems={ITEMS}
            options={editorViewOptions({ theme, lineNumbers, wordWrap, codeFontSize })}
            className={props(diffStyles.patch, editorStyles.code, styles.code).className}
          />
        </EditProvider>
        {gitBlame && (
          <div {...props(viewerStyles.status)}>
            <span>Line 1</span>
            <span {...props(truncate, viewerStyles.statusText)}>{BLAME}</span>
          </div>
        )}
      </div>
    </div>
  );
}

const LINES = CONTENTS.split("\n").length;

const styles = create({
  frame: (lines: number, status: boolean) => ({
    position: "relative",
    height: `calc(${String(lines)} * ${diffView.lineHeight} + 2 * ${space.s2}${status ? ` + ${control.heightMd}` : ""})`,
  }),
  code: { "--diffs-gap-block": space.s2 },
});
