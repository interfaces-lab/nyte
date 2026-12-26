import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";

/** A folder's path that is cut in its middle: the last folder stays, which tells files apart. */
export function PathDetail({ path }: { readonly path: string }): ReactElement {
  const slash = path.lastIndexOf("/");

  return (
    <span title={path} {...props(styles.path)}>
      {slash > 0 && <span {...props(truncate, styles.start)}>{path.slice(0, slash)}</span>}
      <span {...props(truncate, styles.end)}>{path.slice(Math.max(0, slash))}</span>
    </span>
  );
}

const styles = create({
  path: { display: "flex", minWidth: 0 },
  start: { minWidth: 0, flexShrink: 1000 },
  end: { minWidth: 0 },
});
