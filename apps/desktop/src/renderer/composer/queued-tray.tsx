import type { IdEntry, StoreItem } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import {
  TrayHeader,
  TrayList,
  TrayRow,
  TrayRowActions,
  TraySurface,
  TrayTitle,
} from "../shared/tray-surface.tsx";

const styles = create({
  hint: {
    flexShrink: 0,
    whiteSpace: "pre",
  },
  primary: {
    color: role.contentSecondary,
    cursor: "default",
  },
  body: {
    marginBlock: space.s1,
  },
  preview: {
    display: "-webkit-box",
    overflow: "hidden",
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    WebkitBoxOrient: "vertical",
    WebkitLineClamp: 2,
  },
});

function queuedItemPreview(item: StoreItem): string {
  const words = item.text.trim();
  if (words !== "") return words;

  const files = item.files ?? [];
  const imageCount = files.filter((file) => file.mime.startsWith("image/")).length;
  if (imageCount > 0) {
    return imageCount === 1 ? "1 image" : `${String(imageCount)} images`;
  }
  return files.length === 1 ? "1 file" : `${String(files.length)} files`;
}

export interface QueuedTrayProps {
  readonly items: readonly StoreItem[];
  readonly enterSteers: boolean;
  readonly onSteer: (item: StoreItem) => void;
  readonly onRemove: (id: IdEntry) => void;
}

export function QueuedTray({
  items,
  enterSteers,
  onSteer,
  onRemove,
}: QueuedTrayProps): ReactElement | null {
  if (items.length === 0) return null;

  const count = items.length;

  return (
    <TraySurface label="Queued messages">
      <TrayHeader>
        <TrayTitle>
          {String(count)} queued {count === 1 ? "message" : "messages"}
        </TrayTitle>
        {enterSteers && <span {...props(text.sm, styles.hint)}> · Enter to steer</span>}
      </TrayHeader>
      <TrayList role="list" aria-label="Queued messages">
        {items.map((item) => {
          const preview = queuedItemPreview(item);
          return (
            <TrayRow key={item.id} role="listitem" data-queue-row={item.id} revealActions>
              <Row.Primary render={<div />} xstyle={styles.primary}>
                <Row.Body xstyle={styles.body}>
                  <span title={preview} {...props(styles.preview)}>
                    {preview}
                  </span>
                </Row.Body>
              </Row.Primary>
              <TrayRowActions>
                <Button
                  iconOnly
                  icon="arrow-up"
                  aria-label="Steer"
                  title="Sends without stopping the agent"
                  onClick={() => onSteer(item)}
                />
                <Button
                  iconOnly
                  icon="trash"
                  aria-label="Remove queued message"
                  onClick={() => onRemove(item.id)}
                />
              </TrayRowActions>
            </TrayRow>
          );
        })}
      </TrayList>
    </TraySurface>
  );
}
