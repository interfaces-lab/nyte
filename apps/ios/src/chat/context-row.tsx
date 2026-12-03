import { HStack, Host, Image, Menu, Text, Button } from "@expo/ui/swift-ui";
import { buttonStyle, frame, font, foregroundStyle } from "@expo/ui/swift-ui/modifiers";
import { glyphs, layout, space, typeScale, useTheme } from "../ui/theme.ts";

export function ContextRow({
  head,
  heads,
  onChooseHead,
}: {
  head: string | undefined;
  heads: readonly string[];
  onChooseHead: (head: string) => void;
}) {
  const theme = useTheme();

  if (head === undefined || heads.length < 2) return null;

  return (
    <Host matchContents={{ horizontal: true }} style={headHost} ignoreSafeArea="all">
      <Menu
        label={
          <HStack spacing={space.hairline}>
            <Text modifiers={[font(chipFont), foregroundStyle(theme.secondaryLabel)]}>{head}</Text>
            <Image
              systemName="chevron.down"
              size={glyphs.chevron}
              modifiers={[foregroundStyle(theme.secondaryLabel)]}
            />
          </HStack>
        }
        modifiers={[buttonStyle("plain"), frame({ minHeight: layout.target })]}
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

const chipFont = { size: typeScale.meta.fontSize, weight: "medium" } as const;

const headHost = { height: layout.target } as const;
