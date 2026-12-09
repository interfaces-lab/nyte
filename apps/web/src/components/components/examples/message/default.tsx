import { Avatar, AvatarFallback } from "@nyte-ai/ui/avatar";
import {
  Message,
  MessageAvatar,
  MessageContent,
  MessageFooter,
  MessageGroup,
  MessageHeader,
} from "@nyte-ai/ui/message";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";

export function Component() {
  return (
    <MessageGroup {...props(styles.group)}>
      <Message align="start" {...props(styles.row)}>
        <MessageAvatar>
          <Avatar size="sm" tone="blue">
            <AvatarFallback>NY</AvatarFallback>
          </Avatar>
        </MessageAvatar>
        <MessageContent {...props(styles.content)}>
          <MessageHeader {...props(styles.header)}>Nyte</MessageHeader>
          <div>Ready to review the migration diff.</div>
          <MessageFooter {...props(styles.meta)}>Just now</MessageFooter>
        </MessageContent>
      </Message>
    </MessageGroup>
  );
}

const styles = create({
  group: { display: "flex", flexDirection: "column", width: 320 },
  row: { display: "flex", alignItems: "flex-start", gap: space.s2_5 },
  content: { display: "flex", flexDirection: "column", gap: space.s0_5 },
  header: { fontWeight: type.weightMedium },
  meta: { color: role.contentTertiary, fontSize: type.fontSm, lineHeight: type.leadingSm },
});
