import type { ReactElement } from "react";
import { Host } from "@expo/ui";
import { Button, ContextMenu, Group, RNHostView, Section } from "@expo/ui/swift-ui";
import { contentShape, shapes } from "@expo/ui/swift-ui/modifiers";
import { radii, useForcedScheme } from "../ui/theme.ts";
import type { MessageChoice } from "./chat-actions.ts";

/**
 * Wraps a message bubble or attachment tile in a native iOS context menu. Holding lifts the
 * rounded preview over a blurred backdrop, with `choices` listed beside it and the destructive
 * ones in a section of their own at the end. With no choices it renders `children` alone.
 */
export function MessageContextMenu({
  choices,
  children,
}: {
  choices: readonly MessageChoice[];
  children: ReactElement;
}) {
  const forcedScheme = useForcedScheme();

  if (choices.length === 0) return children;

  const regular = choices.filter((choice) => choice.destructive !== true);
  const destructive = choices.filter((choice) => choice.destructive === true);

  return (
    <Host style={MENU_HOST} colorScheme={forcedScheme} ignoreSafeArea="all">
      <ContextMenu>
        <ContextMenu.Trigger>
          <Group modifiers={PREVIEW_SHAPE}>
            <RNHostView matchContents boundedByHost>
              {children}
            </RNHostView>
          </Group>
        </ContextMenu.Trigger>
        <ContextMenu.Items>
          {regular.map(choiceButton)}
          {destructive.length === 0 ? null : <Section>{destructive.map(choiceButton)}</Section>}
        </ContextMenu.Items>
      </ContextMenu>
    </Host>
  );
}

function choiceButton(choice: MessageChoice) {
  return (
    <Button
      key={choice.name}
      label={choice.label}
      systemImage={choice.systemImage}
      role={choice.destructive === true ? "destructive" : undefined}
      onPress={choice.run}
    />
  );
}

const MENU_HOST = { maxWidth: "100%" } as const;

const PREVIEW_SHAPE = [
  contentShape(
    shapes.roundedRectangle({ cornerRadius: radii.bubble, roundedCornerStyle: "continuous" }),
    "contextMenuPreview",
  ),
];
