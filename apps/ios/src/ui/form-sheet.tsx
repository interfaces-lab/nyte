import type { ReactNode } from "react";
import { router } from "expo-router";
import { Button, Form, Host, NavigationStack, Toolbar, ToolbarItem } from "@expo/ui/swift-ui";
import {
  listSectionSpacing,
  listSectionMargins,
  navigationBarTitleDisplayMode,
  navigationTitle,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import type { Theme } from "./theme.ts";
import { space, useTheme } from "./theme.ts";

const fill = { flex: 1 } as const;

export const firstSectionMargin = listSectionMargins({ edges: "top", length: space.control });

export function formModifiers(title: string, theme: Theme) {
  return [
    navigationTitle(title),
    navigationBarTitleDisplayMode("inline"),
    listSectionSpacing(space.gutter),
    tint(theme.link),
  ];
}

/**
 * A form-sheet route's content: a SwiftUI `Form` under a native inline title, with the system
 * close button, which dismisses the route. Its children are the form's sections.
 */
export function FormSheet({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();

  return (
    <Host style={fill}>
      <NavigationStack>
        <Toolbar>
          <Form modifiers={formModifiers(title, theme)}>{children}</Form>
          <Toolbar.Content>
            <ToolbarItem placement="topBarTrailing">
              {/* oxlint-disable-next-line jsx-a11y/aria-role -- a SwiftUI ButtonRole, not an ARIA role */}
              <Button role="close" onPress={closeSheet} />
            </ToolbarItem>
          </Toolbar.Content>
        </Toolbar>
      </NavigationStack>
    </Host>
  );
}

/** Dismisses the sheet on top. A sheet a link opened onto an empty stack goes to the Inbox instead. */
export function closeSheet(): void {
  if (router.canGoBack()) {
    router.back();

    return;
  }

  router.replace("/");
}
