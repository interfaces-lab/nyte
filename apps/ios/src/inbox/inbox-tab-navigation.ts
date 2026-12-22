import { router } from "expo-router";
import type { Href } from "expo-router";

export function openInInbox(href: Href): void {
  if (router.canDismiss()) router.dismissAll();
  router.navigate(href, { withAnchor: true });
}
