import { INBOX_TAB_ANCHORS } from "../../../inbox/inbox-navigation.ts";
import { InboxTabStack } from "../../../inbox/inbox-tab-stack.tsx";

export const unstable_settings = INBOX_TAB_ANCHORS;

export default function TabLayout() {
  return <InboxTabStack />;
}
