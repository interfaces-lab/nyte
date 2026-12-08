import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { chatListStyles } from "../../chat-list/chat-list.stylex.ts";
import { UserMessageView } from "../../chat/transcript/turn-view.tsx";
import { conversation, shell, sidebar } from "../../theme/schema.stylex.ts";
import { PreviewWorkspace } from "./fixtures.tsx";

export function WindowPreview(): ReactElement {
  return (
    <div {...props(styles.window)}>
      <div {...props(styles.sidebar)}>
        <Row interactive xstyle={chatListStyles.navRow}>
          <Row.Primary>
            <Row.Leading xstyle={chatListStyles.navLeading}>
              <Icon name="new-chat" size="sm" />
            </Row.Leading>
            <Row.Label>New Chat</Row.Label>
          </Row.Primary>
        </Row>
        <Row interactive xstyle={chatListStyles.navRow}>
          <Row.Primary>
            <Row.Leading xstyle={chatListStyles.navLeading}>
              <Icon name="search" size="sm" />
            </Row.Leading>
            <Row.Label>Search</Row.Label>
          </Row.Primary>
        </Row>
        <PreviewWorkspace
          selected="active"
          chats={[
            { id: "active", name: "Settings density", age: 2 * 60_000, mark: "done" },
            { id: "other", name: "Release notes", age: 3 * 3_600_000, mark: "done" },
          ]}
        />
      </div>
      <div {...props(styles.card)}>
        <UserMessageView content="Make the settings rows a little tighter." />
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
