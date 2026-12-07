import { TextInput } from "react-native";
import { SymbolView } from "expo-symbols";
import { css, html } from "react-strict-dom";
import type { QuestionAnswers } from "@nyte-ai/plugin/question/schema";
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
import type { OpenQuestion } from "./open-question.ts";

/** One question step's answer as the person builds it: the options chosen and the text typed. */
export interface Draft {
  readonly choices: QuestionAnswers[number];
  readonly custom: string;
}

/** A question step's options, one or several to pick, and a field for the person's own answer. */
export function QuestionChoices({
  item,
  draft,
  labelledBy,
  blocked,
  busy,
  last,
  onChange,
  onSubmit,
}: {
  item: OpenQuestion["questions"][number];
  draft: Draft;
  labelledBy: string;
  blocked: boolean;
  busy: boolean;
  last: boolean;
  onChange: (draft: Draft) => void;
  onSubmit: () => void;
}) {
  const theme = useTheme();

  const choose = (label: string) => {
    if (blocked) return;

    if (!item.multiple) {
      onChange({ choices: [label], custom: "" });

      return;
    }

    onChange({
      ...draft,
      choices: draft.choices.includes(label)
        ? draft.choices.filter((choice) => choice !== label)
        : [...draft.choices, label],
    });
  };

  return (
    <html.div
      role={item.multiple ? "group" : "radiogroup"}
      aria-labelledby={labelledBy}
      aria-busy={busy}
      style={styles.choices}
    >
      {item.options.map((option) => {
        const chosen = draft.choices.includes(option.label);

        return (
          <html.button
            key={option.label}
            role={item.multiple ? "checkbox" : "radio"}
            aria-label={option.label}
            aria-checked={chosen}
            disabled={blocked}
            onClick={() => choose(option.label)}
            style={[styles.choice, chosen && styles.chosen, blocked && styles.disabled]}
          >
            <html.div style={styles.choiceText}>
              <html.span style={textStyles.listTitle}>{option.label}</html.span>
              {option.description === "" ? null : (
                <html.span style={textStyles.meta}>{option.description}</html.span>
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
      <TextInput
        accessibilityLabel={`Type your own answer for ${item.header}`}
        placeholder="Type your own answer"
        placeholderTextColor={theme.secondaryLabel}
        selectionColor={theme.link}
        value={draft.custom}
        editable={!blocked}
        onChangeText={(custom) =>
          onChange({
            choices: !item.multiple && custom.trim() !== "" ? [] : draft.choices,
            custom,
          })
        }
        returnKeyType={last ? "send" : "next"}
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
