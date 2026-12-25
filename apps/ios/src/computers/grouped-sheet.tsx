import type { ReactNode } from "react";
import { Button, Form, Host, NavigationStack, Text, Toolbar, ToolbarItem } from "@expo/ui/swift-ui";
import type { ViewModifier } from "@expo/ui/swift-ui/modifiers";
import {
  buttonStyle,
  controlSize,
  disabled,
  font,
  foregroundStyle,
  frame,
  tint,
} from "@expo/ui/swift-ui/modifiers";
import { closeSheet, formModifiers } from "../ui/form-sheet.tsx";
import { useTheme } from "../ui/theme.ts";

const fill = { flex: 1 } as const;

export function SheetFrame({ children }: { children: ReactNode }) {
  return (
    <Host style={fill}>
      <NavigationStack>
        <Toolbar>
          {children}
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

export function GroupedSheet({ title, children }: { title: string; children: ReactNode }) {
  const theme = useTheme();

  return (
    <SheetFrame>
      <Form modifiers={formModifiers(title, theme)}>{children}</Form>
    </SheetFrame>
  );
}

export function ProminentButton({
  label,
  enabled = true,
  modifiers = [],
  onPress,
}: {
  label: string;
  enabled?: boolean;
  modifiers?: readonly ViewModifier[];
  onPress: () => void;
}) {
  const theme = useTheme();

  return (
    <Button
      onPress={onPress}
      modifiers={[
        buttonStyle("glassProminent"),
        controlSize("large"),
        tint(theme.accent),
        disabled(!enabled),
        ...modifiers,
      ]}
    >
      <Text
        modifiers={[
          font({ textStyle: "body", weight: "semibold" }),
          foregroundStyle(theme.inkOnAccent),
          frame({ maxWidth: Infinity }),
        ]}
      >
        {label}
      </Text>
    </Button>
  );
}
