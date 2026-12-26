import { FileTypeIcon, FileTypeIconSprite } from "@nyte-ai/ui/file-type-icon";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { VirtualList } from "@nyte-ai/ui/virtual-list";
import { create, props } from "@stylexjs/stylex";

const FOLDERS = ["src", "src/components", "src/lib", "test", "docs"];
const NAMES = ["index.ts", "button.tsx", "theme.css", "README.md", "config.json"];

const FILES = Array.from(
  { length: 5000 },
  (_, index) =>
    `${FOLDERS[index % FOLDERS.length] ?? ""}/${String(index)}-${NAMES[index % NAMES.length] ?? ""}`,
);

export function Component() {
  return (
    <div {...props(hairline.ring, styles.frame)}>
      <FileTypeIconSprite />
      <VirtualList
        aria-label="Files"
        items={FILES}
        getItemKey={(path) => path}
        xstyle={styles.list}
        renderItem={(path) => (
          <Row interactive>
            <Row.Primary>
              <FileTypeIcon path={path} />
              <Row.Label>{path.slice(path.lastIndexOf("/") + 1)}</Row.Label>
              <Row.Meta>{path.slice(0, path.lastIndexOf("/"))}</Row.Meta>
            </Row.Primary>
          </Row>
        )}
      />
    </div>
  );
}

const styles = create({
  frame: { display: "flex", width: 320, height: 240, borderRadius: radius.card },
  list: { flex: 1, padding: space.s1 },
});
