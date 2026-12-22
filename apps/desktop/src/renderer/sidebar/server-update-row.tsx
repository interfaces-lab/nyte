import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { Loader } from "@nyte-ai/ui/loader";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useId, useRef } from "react";
import type { ReactElement } from "react";
import { sidebar } from "../theme/schema.stylex.ts";
import { useFinishUpdate } from "./finish-update.tsx";
import { useServerUpdate, waitSentence } from "./server-update.ts";

const NARROW = "@container nyte-sidebar (max-width: 18.9em)";

const styles = create({
  row: {
    display: "grid",
    columnGap: sidebar.rowGap,
    flexShrink: 0,
    marginInline: sidebar.gutter,
    marginBlockStart: sidebar.gutter,
    color: role.contentPrimary,
  },
  waiting: {
    alignItems: "baseline",
    gridTemplateColumns: { default: "minmax(0, 1fr) auto", [NARROW]: "minmax(0, 1fr)" },
    paddingInlineStart: sidebar.headerInset,
  },
  restarting: {
    alignItems: "center",
    gridTemplateColumns: "auto minmax(0, 1fr)",
    minHeight: sidebar.rowHeight,
    paddingInlineStart: sidebar.rowPaddingInline,
    color: role.contentSecondary,
  },
  loader: { width: sidebar.iconSlot },
  detail: { gridColumn: "1 / -1", gridRow: 2, marginInlineEnd: sidebar.rowPaddingInline },
  action: {
    gridRow: { default: 1, [NARROW]: 3 },
    gridColumn: { default: 2, [NARROW]: 1 },
    justifySelf: "start",
    marginBlockStart: { default: null, [NARROW]: space.s1_5 },
  },
});

function buttonAfter(row: Element | null | undefined): HTMLButtonElement | null | undefined {
  return row?.nextElementSibling?.querySelector("button");
}

function handFocusOn(button: HTMLButtonElement): () => void {
  return () => {
    if (button !== button.ownerDocument.activeElement) return;
    buttonAfter(button.closest("[data-server-update]"))?.focus({ preventScroll: true });
  };
}

/**
 * The row over the sidebar's footer while the server still has to restart to finish an update. It
 * says what the restart waits for and offers Finish Now, then says that it's finishing. It draws
 * nothing otherwise. When Finish Now goes away with the keyboard's focus, the footer's button
 * takes it.
 */
export function ServerUpdateRow({
  connection,
  providerName,
}: {
  readonly connection: Connection;
  readonly providerName: (provider: string) => string;
}): ReactElement {
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const update = useServerUpdate();
  const waiting = update?.kind === "waiting";
  const restarting = update?.kind === "restarting";
  const finish = useFinishUpdate({
    connection,
    update,
    providerName,
    finalFocus: () => root.current?.querySelector("button") ?? buttonAfter(root.current) ?? true,
  });

  return (
    <div
      ref={root}
      data-server-update={update?.kind ?? ""}
      {...props(
        text.base,
        (waiting || restarting) && styles.row,
        waiting && styles.waiting,
        restarting && styles.restarting,
      )}
    >
      {restarting && (
        <Row.Leading xstyle={styles.loader}>
          <Loader />
        </Row.Leading>
      )}
      <Row.Label id={`${id}-title`} role="status">
        {waiting ? "Update almost done" : restarting ? "Finishing the update…" : null}
      </Row.Label>
      {waiting && (
        <>
          <Row.Description id={`${id}-detail`} xstyle={styles.detail}>
            {waitSentence(update.on, providerName)}
          </Row.Description>
          <Button
            ref={handFocusOn}
            variant="outline"
            size="xs"
            aria-describedby={`${id}-title ${id}-detail`}
            loading={finish.busy}
            xstyle={styles.action}
            onClick={finish.press}
          >
            {finish.label}
          </Button>
        </>
      )}
      {finish.dialog}
    </div>
  );
}
