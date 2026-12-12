import { HStack, Host, Image, Text } from "@expo/ui/swift-ui";
import { accessibilityLabel, font, foregroundStyle, frame } from "@expo/ui/swift-ui/modifiers";
import { useModelsFeed } from "@nyte-ai/sdk/react";
import type { StoreModel } from "@nyte-ai/sdk/server";
import {
  CONTEXT_WARNING_PERCENT,
  chatContext,
  contextPercent,
  formatTokens,
} from "@nyte-ai/sdk/view";
import { useConnection } from "../computers/host-context.tsx";
import { iconSizes, sizes, space, useTheme } from "../ui/theme.ts";

/**
 * How much of its model's context window the chat's latest response took, as "42% used · 84K /
 * 200K", in the warning colour once the chat nears its window. Hidden until both are known.
 */
export function ContextRow({
  tokens,
  model,
}: {
  /** `turns.watch`'s `chat.context`. */
  tokens: number | undefined;
  /** The chat's own model, `chat.model`; the server's default stands in without one. */
  model: StoreModel | undefined;
}) {
  const theme = useTheme();
  const models = useModelsFeed(useConnection());
  const context = chatContext(tokens, model, models.status === "ready" ? models.data : undefined);
  const percent = context === undefined ? undefined : contextPercent(context);

  if (context === undefined || percent === undefined) return null;
  const near = percent >= CONTEXT_WARNING_PERCENT;
  const tone = near ? theme.warningInk : theme.secondaryLabel;
  const used = `${String(percent)}% used`;
  const detail = `${formatTokens(context.tokens)} / ${formatTokens(context.window)}`;

  return (
    <Host matchContents={{ horizontal: true }} style={contextHost} ignoreSafeArea="all">
      <HStack
        spacing={space.tight}
        modifiers={[
          frame({ minHeight: sizes.target }),
          accessibilityLabel(`Context ${used}, ${detail} tokens`),
        ]}
      >
        <Image
          systemName={near ? "gauge.high" : "gauge.medium"}
          size={iconSizes.chevron}
          modifiers={[foregroundStyle(tone)]}
        />
        <Text modifiers={[font(chipFont), foregroundStyle(tone)]}>{used}</Text>
        <Text modifiers={[font(detailFont), foregroundStyle(theme.tertiaryLabel)]}>{detail}</Text>
      </HStack>
    </Host>
  );
}

const chipFont = { textStyle: "footnote", weight: "medium" } as const;

const detailFont = { textStyle: "footnote" } as const;

const contextHost = { minHeight: sizes.target } as const;
