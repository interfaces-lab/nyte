import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { UserMessageView } from "../../chat/user-message.tsx";
import { WorkspaceRow } from "../../sidebar/lists.tsx";
import { sidebarStyles } from "../../sidebar/sidebar.stylex.ts";
import { conversation, shell, sidebar } from "../../theme/schema.stylex.ts";

const MESSAGE = { text: "Make the settings rows a little tighter.", files: [] };

const CHATS = [
  { name: "Settings density", age: "2m", selected: true },
  { name: "Release notes", age: "3h", selected: false },
];

export function WindowPreview(): ReactElement {
  return (
    <div {...props(styles.window)}>
      <div {...props(styles.sidebar)}>
        <Row interactive xstyle={sidebarStyles.navRow}>
          <Row.Primary>
            <Row.Leading xstyle={sidebarStyles.navLeading}>
              <Icon name="new-chat" size="sm" />
            </Row.Leading>
            <Row.Label>New Chat</Row.Label>
          </Row.Primary>
        </Row>
        <Row interactive xstyle={sidebarStyles.navRow}>
          <Row.Primary>
            <Row.Leading xstyle={sidebarStyles.navLeading}>
              <Icon name="search" size="sm" />
            </Row.Leading>
            <Row.Label>Search</Row.Label>
          </Row.Primary>
        </Row>
        <WorkspaceRow
          name="nyte"
          path="~/Developer/nyte"
          available
          active
          expanded
          onExpandedChange={() => undefined}
          onNewChat={undefined}
          onArchiveAll={undefined}
          onRemove={() => undefined}
        >
          {CHATS.map((chat) => (
            <Row
              key={chat.name}
              selected={chat.selected}
              xstyle={[
                sidebarStyles.rowSurface,
                sidebarStyles.chatRow,
                chat.selected && [sidebarStyles.rowSelected, sidebarStyles.chatRowSelected],
              ]}
            >
              {chat.selected && <Row.Backdrop xstyle={sidebarStyles.rowSelection} />}
              <Row.Primary>
                <Row.Leading xstyle={sidebarStyles.rowIcon} />
                <Row.Label xstyle={sidebarStyles.chatTitle}>{chat.name}</Row.Label>
                <Row.Meta xstyle={sidebarStyles.rowMeta}>{chat.age}</Row.Meta>
              </Row.Primary>
            </Row>
          ))}
        </WorkspaceRow>
      </div>
      <div {...props(styles.card)}>
        <UserMessageView content={MESSAGE} entry="preview" clipped={false} editing={undefined} />
        <span {...props(styles.actions)}>
          <Button variant="solid" tone="primary">
            Create Pull Request
          </Button>
        </span>
      </div>
    </div>
  );
}

const styles = create({
  window: {
    display: "flex",
    backgroundColor: role.windowWash,
    backgroundImage: `linear-gradient(${role.sidebarMaterial}, ${role.sidebarMaterial})`,
  },
  sidebar: {
    display: "flex",
    flexDirection: "column",
    gap: sidebar.listGap,
    width: 208,
    flexShrink: 0,
    padding: sidebar.gutter,
  },
  card: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "space-between",
    gap: conversation.rowGap,
    flex: 1,
    minWidth: 0,
    marginBlock: shell.cardInset,
    marginInlineEnd: shell.cardInset,
    padding: space.s4,
    borderRadius: shell.cardRadius,
    backgroundColor: role.surfaceMaterial,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
  },
  actions: { display: "flex", justifyContent: "flex-end" },
});
