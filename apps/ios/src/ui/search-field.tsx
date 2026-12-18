import { StyleSheet, TextInput } from "react-native";
import { css, html } from "react-strict-dom";
import { SymbolView } from "expo-symbols";
import { tokens, useTheme, space, sizes, radii, typeScale } from "./theme.ts";

const SEARCH_GLYPH = 17;

const PLACEHOLDER = "Search chats and commands";

/**
 * A search field in content: the command palette's, the model sheet's, and the Search tab's in the
 * dock. Its props are named as NDS's `Input` names them.
 */
export function SearchField({
  value,
  onValueChange,
  onSubmit,
  placeholder = PLACEHOLDER,
  autoFocus = true,
}: {
  value: string;
  onValueChange: (value: string) => void;
  onSubmit?: () => void;
  placeholder?: string;
  autoFocus?: boolean;
}) {
  const theme = useTheme();

  return (
    <html.div style={styles.field}>
      <SymbolView name="magnifyingglass" size={SEARCH_GLYPH} tintColor={theme.secondaryLabel} />
      <TextInput
        autoFocus={autoFocus}
        value={value}
        onChangeText={onValueChange}
        placeholder={placeholder}
        placeholderTextColor={theme.secondaryLabel}
        selectionColor={theme.selectedAccent}
        returnKeyType="search"
        autoCorrect={false}
        accessibilityLabel={placeholder}
        onSubmitEditing={onSubmit}
        style={[input.text, { color: theme.label }]}
      />
    </html.div>
  );
}

const input = StyleSheet.create({
  text: {
    flex: 1,
    fontSize: typeScale.rowLabel.fontSize,
    paddingVertical: 0,
  },
});

const styles = css.create({
  field: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    gap: space.control,
    minHeight: sizes.target,
    paddingInline: sizes.chipPadding,
    borderRadius: radii.capsule,
    borderCurve: "continuous",
    backgroundColor: tokens.buttonFill,
  },
});
