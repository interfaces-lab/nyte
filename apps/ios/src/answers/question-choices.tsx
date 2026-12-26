import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { ChosenTint } from "../ui/chosen-tint.tsx";
import {
  cards,
  iconSizes,
  opacities,
  sizes,
  space,
  textStyles,
  tokens,
  useTheme,
} from "../ui/theme.ts";
import { Text } from "@nyte-ai/ui/text";

export function QuestionChoices({
  dock,
  labelledBy,
  blocked,
}: {
  dock: QuestionDock;
  labelledBy: string;
  blocked: boolean;
}) {
  const theme = useTheme();
  const field = dock.field;

  if (field.options.length === 0) return null;

  return (
    <html.div
      role={field.multiple ? "group" : "radiogroup"}
      aria-labelledby={labelledBy}
      aria-busy={dock.pending}
      style={styles.choices}
    >
      {field.options.map((option) => {
        const chosen = dock.isSelected(option.label);
        const description = option.description ?? "";

        return (
          <html.button
            key={option.label}
            role={field.multiple ? "checkbox" : "radio"}
            aria-label={option.label}
            aria-checked={chosen}
            disabled={blocked}
            onClick={() => dock.select(option.label)}
            style={[styles.choice, chosen && styles.chosen, blocked && styles.disabled]}
          >
            {chosen ? <ChosenTint /> : null}
            <html.div style={styles.choiceText}>
              <html.span style={textStyles.listTitle}>{option.label}</html.span>
              {description === "" ? null : (
                <Text size="base" tone="secondary" tabular>
                  {description}
                </Text>
              )}
            </html.div>
            {chosen ? (
              <SymbolView
                name="checkmark.circle.fill"
                size={iconSizes.row}
                tintColor={theme.accent}
              />
            ) : null}
          </html.button>
        );
      })}
    </html.div>
  );
}

const styles = css.create({
  choices: { display: "flex", flexDirection: "column", gap: space.control },
  choice: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    position: "relative",
    minHeight: sizes.target,
    paddingBlock: cards.insetBlock,
    paddingInline: cards.optionInline,
    borderWidth: 0,
    borderRadius: cards.optionRadius,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
    overflow: "hidden",
    opacity: { default: 1, ":active": opacities.pressed },
  },
  chosen: {
    paddingBlock: cards.insetBlock - cards.selectedRing,
    paddingInline: cards.optionInline - cards.selectedRing,
    borderWidth: cards.selectedRing,
    borderStyle: "solid",
    borderColor: tokens.accent,
  },
  choiceText: {
    display: "flex",
    flexDirection: "column",
    alignItems: "flex-start",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
  },
  disabled: { opacity: opacities.disabled },
});
