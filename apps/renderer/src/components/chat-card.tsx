import { create, props } from "@stylexjs/stylex";
import { createContext, use, useState } from "react";
import type { ComponentProps, ReactElement, ReactNode } from "react";
import type { ChatsRow, IdChat } from "@nyte-ai/sdk/server";
import { Icon, IconSwap } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { MenuItem } from "@nyte-ai/ui/menu";
import {
  createPreviewCardHandle,
  PreviewCard,
  PreviewCardContent,
  PreviewCardTrigger,
} from "@nyte-ai/ui/preview-card";
import { Row } from "@nyte-ai/ui/row";
import { srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { row, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useCopyConfirmation } from "./copy-confirmation.ts";

const OPEN_DELAY_MS = 250;
const CLOSE_DELAY_MS = 100;

const PLACEMENTS = {
  row: { side: "right", align: "start", sideOffset: 4 },
  tab: { side: "bottom", align: "center", sideOffset: 8 },
} as const;

export interface ChatFact {
  readonly kind: "repository" | "worktree" | "folder";
  readonly text: string;
  readonly detail?: string;
  readonly copy: string;
}

const ICONS = {
  repository: "git-branch",
  worktree: "git",
  folder: "folder",
} satisfies Record<ChatFact["kind"], IconName>;

const COPY_LABELS = {
  repository: "Copy Path",
  worktree: "Copy Worktree Path",
  folder: "Copy Path",
} satisfies Record<ChatFact["kind"], string>;

const styles = create({
  card: { gap: space.s2, padding: space.s1 },
  block: { display: "flex", flexDirection: "column" },
  title: {
    paddingInline: row.paddingInlineMd,
    paddingBlock: space.s1,
    fontWeight: type.weightMedium,
    overflowWrap: "anywhere",
  },
  fact: { paddingBlock: space.s1 },
  factPrimary: { alignItems: "start" },
  icon: { height: type.leadingSm, color: role.contentTertiary },
  wrap: { whiteSpace: "normal", overflowWrap: "anywhere" },
  copy: { color: role.contentTertiary },
  copyLine: { display: "grid", placeItems: "center", height: type.leadingSm },
  footer: { paddingInline: row.paddingInlineMd, paddingBlockEnd: space.s1 },
});

export interface ChatCardEntry {
  readonly id: IdChat;
  readonly title: string;
  readonly folder?: string;
  readonly branch?: string;
}

export interface ChatCardPayload {
  readonly label: string;
  readonly chats: readonly ChatCardEntry[];
  readonly footer?: ReactNode;
}

const ChatCardHandle = createContext<
  ReturnType<typeof createPreviewCardHandle<ChatCardPayload>> | undefined
>(undefined);

export function chatCardFactsForEntry(entry: ChatCardEntry): readonly ChatFact[] {
  const facts: ChatFact[] = [];
  if (entry.folder !== undefined && entry.folder.length > 0) {
    const trimmed = entry.folder.replace(/[\\/]+$/u, "");
    const basename = trimmed.split(/[\\/]/u).at(-1) || entry.folder;
    facts.push({
      kind: entry.branch !== undefined ? "repository" : "folder",
      text: entry.branch !== undefined ? `${basename} (${entry.branch})` : basename,
      detail: entry.folder,
      copy: entry.folder,
    });
  }
  return facts;
}

export function chatCardEntryFromRow(rowData: ChatsRow, branch?: string): ChatCardEntry {
  return {
    id: rowData.id,
    title: rowData.title.trim() || "New Chat",
    ...(rowData.folder !== undefined ? { folder: rowData.folder } : {}),
    ...(branch !== undefined ? { branch } : {}),
  };
}

export function ChatCardGroup({
  placement,
  children,
}: {
  readonly placement: keyof typeof PLACEMENTS;
  readonly children: ReactNode;
}): ReactElement {
  const [handle] = useState(createPreviewCardHandle<ChatCardPayload>);

  return (
    <ChatCardHandle value={handle}>
      {children}
      <PreviewCard handle={handle}>
        {({ payload }) =>
          payload !== undefined && <ChatCardContent placement={placement} card={payload} />
        }
      </PreviewCard>
    </ChatCardHandle>
  );
}

export function ChatCardTrigger({
  card,
  ...trigger
}: Omit<
  ComponentProps<typeof PreviewCardTrigger>,
  "handle" | "payload" | "delay" | "closeDelay"
> & {
  readonly card: ChatCardPayload;
}): ReactElement {
  return (
    <PreviewCardTrigger
      handle={use(ChatCardHandle)}
      payload={card}
      delay={OPEN_DELAY_MS}
      closeDelay={CLOSE_DELAY_MS}
      {...trigger}
    />
  );
}

function ChatCardContent({
  placement,
  card,
}: {
  readonly placement: keyof typeof PLACEMENTS;
  readonly card: ChatCardPayload;
}): ReactElement {
  return (
    <PreviewCardContent {...PLACEMENTS[placement]} xstyle={styles.card}>
      {card.chats.length === 0 ? (
        <div {...props(text.base, styles.title)}>{card.label}</div>
      ) : (
        card.chats.map((entry) => <ChatBlock key={entry.id} entry={entry} />)
      )}
      {card.footer !== undefined && <div {...props(styles.footer)}>{card.footer}</div>}
    </PreviewCardContent>
  );
}

export function ChatCopyMenuItems({
  folder,
  branch,
}: {
  readonly folder?: string;
  readonly branch?: string;
}): ReactElement | null {
  if (folder === undefined && branch === undefined) return null;

  return (
    <>
      {folder !== undefined && (
        <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(folder)}>
          Copy Path
        </MenuItem>
      )}
      {branch !== undefined && (
        <MenuItem icon="copy" onClick={() => void navigator.clipboard.writeText(branch)}>
          Copy Branch
        </MenuItem>
      )}
    </>
  );
}

function ChatBlock({ entry }: { readonly entry: ChatCardEntry }): ReactElement {
  const facts = chatCardFactsForEntry(entry);

  return (
    <div {...props(styles.block)}>
      <div {...props(text.base, styles.title)}>{entry.title}</div>
      {facts.map((fact) => (
        <FactLine key={fact.kind} fact={fact} />
      ))}
    </div>
  );
}

function FactLine({ fact }: { readonly fact: ChatFact }): ReactElement {
  const confirmation = useCopyConfirmation();

  return (
    <Row interactive xstyle={styles.fact}>
      <Row.Primary
        aria-description={COPY_LABELS[fact.kind]}
        onClick={() => confirmation.copy(fact.copy)}
        xstyle={styles.factPrimary}
      >
        <Row.Leading xstyle={styles.icon}>
          <Icon name={ICONS[fact.kind]} size="sm" />
        </Row.Leading>
        <Row.Body>
          <Row.Label xstyle={[text.sm, styles.wrap]}>{fact.text}</Row.Label>
          {fact.detail !== undefined && (
            <Row.Description xstyle={styles.wrap}>{fact.detail}</Row.Description>
          )}
        </Row.Body>
        <Row.Meta xstyle={styles.copy}>
          <span {...props(styles.copyLine)}>
            <IconSwap name={confirmation.copied ? "checkmark" : "copy"} size="xs" />
          </span>
        </Row.Meta>
      </Row.Primary>
      <span role="status" {...props(srOnly)}>
        {confirmation.copied ? "Copied" : ""}
      </span>
    </Row>
  );
}
