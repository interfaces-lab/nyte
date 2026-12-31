import { SymbolView } from "expo-symbols";
import { TextInput } from "react-native";
import { css, html } from "react-strict-dom";
import type { QuestionDock } from "@nyte-ai/sdk/react";
import { useScrollerContext } from "../chat/message-scroller.tsx";
import { ChosenTint } from "../ui/chosen-tint.tsx";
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
import { askFieldStyle } from "./ask-card.tsx";
import { Text } from "@nyte-ai/ui/text";

/** The question's options, then Type your answer when it takes the person's own words. */
export function QuestionChoices({
  dock,
  labelledBy,
  blocked,
}: {
  dock: QuestionDock;
  labelledBy: string;
  blocked: boolean;
}) {
  const field = dock.field;

  if (field.options.length === 0 && !dock.ownWords) return null;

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
            style={[styles.row, styles.choice, chosen && styles.chosen, blocked && styles.disabled]}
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
            <Mark multiple={field.multiple} chosen={chosen} />
          </html.button>
        );
      })}
      {dock.ownWords ? <OwnAnswer dock={dock} blocked={blocked} /> : null}
    </html.div>
  );
}

const OWN_FIELD = { paddingVertical: (sizes.target - typeScale.content.lineHeight) / 2 } as const;

const OWN_MARK = { marginRight: cards.optionInline } as const;

function OwnAnswer({ dock, blocked }: { dock: QuestionDock; blocked: boolean }) {
  const theme = useTheme();
  const { scrollToEnd } = useScrollerContext();
  const chosen = dock.ownChosen;

  return (
    <html.div style={[styles.row, blocked && styles.disabled]}>
      {chosen ? <ChosenTint /> : null}
      <TextInput
        accessibilityLabel="Your answer"
        accessibilityState={{ selected: chosen }}
        placeholder="Type your answer"
        placeholderTextColor={theme.secondaryLabel}
        selectionColor={theme.accent}
        value={dock.document.text}
        editable={!blocked}
        multiline
        scrollEnabled={false}
        submitBehavior="blurAndSubmit"
        returnKeyType="done"
        onChangeText={(text) =>
          dock.changeDocument({ text, selectionStart: text.length, selectionEnd: text.length })
        }
        onPress={dock.selectOwn}
        onFocus={() => {
          dock.selectOwn();
          scrollToEnd();
        }}
        style={[askFieldStyle(theme), OWN_FIELD]}
      />
      <Mark multiple={dock.field.multiple} chosen={chosen} style={OWN_MARK} />
      {chosen ? <html.div aria-hidden style={styles.ring} /> : null}
    </html.div>
  );
}

function Mark({
  multiple,
  chosen,
  style,
}: {
  multiple: boolean;
  chosen: boolean;
  style?: typeof OWN_MARK;
}) {
  const theme = useTheme();
  const filled = multiple ? "checkmark.square.fill" : "largecircle.fill.circle";
  const empty = multiple ? "square" : "circle";

  return (
    <SymbolView
      name={chosen ? filled : empty}
      size={iconSizes.row}
      tintColor={chosen ? theme.accent : theme.tertiaryLabel}
      style={style}
    />
  );
}

const styles = css.create({
  choices: { display: "flex", flexDirection: "column", gap: space.control },
  row: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    position: "relative",
    minHeight: sizes.target,
    borderRadius: cards.optionRadius,
    borderCurve: "continuous",
    backgroundColor: tokens.groupedCard,
    overflow: "hidden",
  },
  choice: {
    gap: space.slot,
    paddingBlock: cards.insetBlock,
    paddingInline: cards.optionInline,
    borderWidth: 0,
    opacity: { default: 1, ":active": opacities.pressed },
  },
  chosen: {
    paddingBlock: cards.insetBlock - cards.selectedRing,
    paddingInline: cards.optionInline - cards.selectedRing,
    borderWidth: cards.selectedRing,
    borderStyle: "solid",
    borderColor: tokens.accent,
  },
  ring: {
    position: "absolute",
    inset: 0,
    borderRadius: cards.optionRadius,
    borderCurve: "continuous",
    borderWidth: cards.selectedRing,
    borderStyle: "solid",
    borderColor: tokens.accent,
    pointerEvents: "none",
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
