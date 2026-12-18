import { TextInput } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import {
  cards,
  iconSizes,
  opacities,
  sizes,
  space,
  textStyles,
  tokens,
  typeScale,
  useTheme,
} from "../ui/theme.ts";
import { Text } from "@nyte-ai/ui/text";

/** A question step's options, one or several to pick. */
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
                tintColor={theme.selectedAccent}
              />
            ) : null}
          </html.button>
        );
      })}
    </html.div>
  );
}

/** The owner's own answer to a question step, where no composer takes it. */
export function OwnAnswerField({
  dock,
  blocked,
  onSubmit,
}: {
  dock: QuestionDock;
  blocked: boolean;
  onSubmit: () => void;
}) {
  const theme = useTheme();

  return (
    <TextInput
      accessibilityLabel={`Your own answer to ${dock.field.header}`}
      placeholder="Answer in your own words"
      placeholderTextColor={theme.secondaryLabel}
      selectionColor={theme.link}
      value={dock.document.text}
      editable={!blocked}
      onChangeText={(text) =>
        dock.changeDocument({ text, selectionStart: text.length, selectionEnd: text.length })
      }
      returnKeyType={dock.last ? "send" : "next"}
      onSubmitEditing={onSubmit}
      style={{
        ...typeScale.content,
        fontWeight: "400",
        color: theme.label,
        backgroundColor: theme.groupedCard,
        minHeight: sizes.target,
        paddingVertical: cards.insetBlock - sizes.hairline,
        paddingHorizontal: cards.optionInline - sizes.hairline,
        borderWidth: sizes.hairline,
        borderColor: theme.divider,
        borderRadius: cards.optionRadius,
        borderCurve: "continuous",
      }}
    />
  );
}

const styles = css.create({
  choices: { display: "flex", flexDirection: "column", gap: space.control },
  choice: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.slot,
    minHeight: sizes.target,
    paddingBlock: cards.insetBlock - sizes.hairline,
    paddingInline: cards.optionInline - sizes.hairline,
    borderWidth: sizes.hairline,
    borderStyle: "solid",
    borderColor: tokens.divider,
    borderRadius: cards.optionRadius,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
    opacity: { default: 1, ":active": opacities.pressed },
  },
  chosen: {
    paddingBlock: cards.insetBlock - cards.selectedRing,
    paddingInline: cards.optionInline - cards.selectedRing,
    borderWidth: cards.selectedRing,
    borderColor: tokens.selectedAccent,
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
