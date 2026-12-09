import { HStack, Host, Image, Menu, Text, Button } from "@expo/ui/swift-ui";
import {
  accessibilityLabel,
  buttonStyle,
  frame,
  font,
  foregroundStyle,
} from "@expo/ui/swift-ui/modifiers";
import type { HeadName } from "@nyte-ai/sdk";
import { useTheme, space, sizes, iconSizes } from "../ui/theme.ts";

export function ContextRow({
  head,
  heads,
  onChooseHead,
}: {
  head: string | undefined;
  heads: readonly HeadName[];
  onChooseHead: (head: HeadName) => void;
}) {
  const theme = useTheme();

  if (head === undefined || heads.length < 2) return null;

  return (
    <Host matchContents={{ horizontal: true }} style={headHost} ignoreSafeArea="all">
      <Menu
        label={
          <HStack spacing={space.tight}>
            <Text modifiers={[font(chipFont), foregroundStyle(theme.secondaryLabel)]}>{head}</Text>
            <Image
              systemName="chevron.down"
              size={iconSizes.chevron}
              modifiers={[foregroundStyle(theme.secondaryLabel)]}
            />
          </HStack>
        }
        modifiers={[
          buttonStyle("plain"),
          frame({ minHeight: sizes.target }),
          accessibilityLabel(`Branch, ${head}`),
        ]}
      >
        {heads.map((name) => (
          <Button
            key={name}
            label={name}
            systemImage={name === head ? "checkmark" : undefined}
            onPress={() => onChooseHead(name)}
          />
        ))}
      </Menu>
    </Host>
  );
}

const chipFont = { textStyle: "footnote", weight: "medium" } as const;

const headHost = { minHeight: sizes.target } as const;
