import { create, props } from "@stylexjs/stylex";
import type { ReactElement, ReactNode } from "react";

import { Loader } from "../loader.tsx";
import { Popover } from "../popover.tsx";
import { space } from "../styles/schema.stylex.ts";
import { hairline } from "../styles/hairline.stylex.ts";
import { text } from "../styles/text.stylex.ts";
import { role, type } from "../styles/vars.stylex.ts";

/** `message` fits one sentence, `docs` a signature and its prose, `code` a list with its detail beside it. */
export type EditorPopupWidth = "message" | "docs" | "code";

export interface EditorPopupAnchor {
  readonly getBoundingClientRect: () => DOMRect;
}

const widths = create({
  message: { maxWidth: "min(360px, var(--available-width))" },
  docs: { maxWidth: "min(480px, var(--available-width))" },
  code: { maxWidth: "min(640px, var(--available-width))" },
});

const styles = create({
  popup: {
    display: "flex",
    flexDirection: "column",
    width: "max-content",
    maxHeight: "min(320px, var(--available-height))",
    padding: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  section: {
    display: "flex",
    flexDirection: "column",
    gap: space.s1,
    minWidth: 0,
    paddingBlock: space.s2,
    paddingInline: space.s3,
  },
  signature: {
    fontFamily: type.fontMono,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
  },
  statusRow: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: space.s0_5,
    paddingBlock: space.s1,
    paddingInline: space.s1_5,
  },
  message: {
    display: "flex",
    alignItems: "center",
    gap: space.s2,
    paddingBlock: space.s1_5,
    paddingInline: space.s2_5,
  },
  messageText: { display: "flex", flexDirection: "column", flex: 1, minWidth: 0 },
  detail: { color: role.contentSecondary, overflowWrap: "anywhere" },
  action: { flexShrink: 0 },
});

/**
 * The floating surface for what a language server says about the code under the caret.
 * Its children are sections laid flush, each separated from the one before by a hairline.
 */
export function EditorPopup({
  anchor,
  label,
  width = "docs",
  side = "bottom",
  role: popupRole,
  initialFocus = false,
  onClose,
  onPointerEnter,
  onPointerLeave,
  children,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly label: string;
  readonly width?: EditorPopupWidth;
  readonly side?: "top" | "bottom";
  readonly role?: "status" | "alert";
  readonly initialFocus?: boolean;
  readonly onClose: () => void;
  readonly onPointerEnter?: () => void;
  readonly onPointerLeave?: () => void;
  readonly children: ReactNode;
}): ReactElement {
  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side={side} align="start" sideOffset={4}>
          <Popover.Popup
            initialFocus={initialFocus}
            aria-label={label}
            role={popupRole}
            xstyle={[styles.popup, widths[width]]}
            onPointerEnter={onPointerEnter}
            onPointerLeave={onPointerLeave}
          >
            {children}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** Body text, lists and metadata. */
export function EditorPopupSection({ children }: { readonly children: ReactNode }): ReactElement {
  return <div {...props(text.base, styles.section, hairline.blockStartBetween)}>{children}</div>;
}

/** The symbol's declaration in the code font, set at the body size. */
export function EditorPopupSignature({ children }: { readonly children: ReactNode }): ReactElement {
  return (
    <div {...props(styles.section, styles.signature, hairline.blockStartBetween)}>{children}</div>
  );
}

/** A row of actions for the sections above it, such as Quick Fix. */
export function EditorPopupStatusRow({ children }: { readonly children: ReactNode }): ReactElement {
  return <div {...props(text.sm, styles.statusRow, hairline.blockStartBetween)}>{children}</div>;
}

/**
 * One line from the caret: a lookup that is still running, found nothing, or failed.
 * It sits above the caret so the line being typed stays visible.
 */
export function CaretMessage({
  anchor,
  message,
  detail,
  busy = false,
  action,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly message: string;
  readonly detail?: string;
  readonly busy?: boolean;
  readonly action?: ReactNode;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <EditorPopup
      anchor={anchor}
      label={message}
      width="message"
      side="top"
      role={busy ? "status" : "alert"}
      onClose={onClose}
    >
      <div {...props(text.sm, styles.message)}>
        {busy && <Loader />}
        <span {...props(styles.messageText)}>
          <span>{message}</span>
          {detail !== undefined && <span {...props(styles.detail)}>{detail}</span>}
        </span>
        {action !== undefined && <span {...props(styles.action)}>{action}</span>}
      </div>
    </EditorPopup>
  );
}
