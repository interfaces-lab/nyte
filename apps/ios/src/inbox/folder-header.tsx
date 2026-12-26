import { Pressable } from "react-native";
import type { SFSymbol } from "expo-symbols";
import { css, html } from "react-strict-dom";
import { Glyph } from "../ui/glyph.tsx";
import { haptic } from "../ui/haptics.ts";
import { Inset } from "../ui/layout.tsx";
import { opacities, sizes, space, textStyles, textTones } from "../ui/theme.ts";

export function FolderHeader({
  name,
  first,
  add,
  fold,
}: {
  name: string;
  first: boolean;
  add?: { readonly label: string; readonly disabled: boolean; readonly start: () => void };
  fold?: { readonly open: boolean; readonly toggle: () => void };
}) {
  return (
    <Inset>
      <html.div style={[styles.header, first && styles.first]}>
        <html.h2 style={[textStyles.content, textTones.secondaryLabel, styles.name]}>
          {name}
        </html.h2>
        {add === undefined ? null : (
          <HeaderButton
            label={add.label}
            symbol="plus.circle"
            disabled={add.disabled}
            onPress={add.start}
          />
        )}
        {fold === undefined ? null : (
          <html.div style={styles.fold}>
            <HeaderButton
              label={name}
              symbol={fold.open ? "chevron.down" : "chevron.right"}
              expanded={fold.open}
              onPress={fold.toggle}
            />
          </html.div>
        )}
      </html.div>
    </Inset>
  );
}

export function ListTitle({ children }: { children: string }) {
  return (
    <Inset>
      <html.h2 style={[textStyles.content, textTones.secondaryLabel, styles.title]}>
        {children}
      </html.h2>
    </Inset>
  );
}

export function NeedHeader({
  name,
  count,
  first,
}: {
  name: string;
  count: number;
  first: boolean;
}) {
  return (
    <Inset>
      <html.div style={[styles.header, styles.counted, first && styles.first]}>
        <html.h2 style={[textStyles.content, textTones.secondaryLabel, styles.needName]}>
          {name}
        </html.h2>
        <html.span style={[textStyles.content, textTones.tertiaryLabel]}>{String(count)}</html.span>
      </html.div>
    </Inset>
  );
}

function HeaderButton({
  label,
  symbol,
  disabled = false,
  expanded,
  onPress,
}: {
  label: string;
  symbol: SFSymbol;
  disabled?: boolean;
  expanded?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, expanded }}
      disabled={disabled}
      onPress={() => {
        haptic("selection");
        onPress();
      }}
    >
      {({ pressed }) => (
        <html.div
          style={[styles.button, pressed && styles.pressed, disabled && styles.disabled]}
          aria-hidden
        >
          <Glyph
            name={symbol}
            size={expanded === undefined ? "row" : "chevron"}
            tone="secondaryLabel"
          />
        </html.div>
      )}
    </Pressable>
  );
}

const styles = css.create({
  header: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    minHeight: sizes.target,
    paddingTop: space.control,
    paddingInlineStart: space.control,
  },
  first: { paddingTop: space.tight },
  counted: { gap: space.glyphLabel },
  needName: { margin: 0, fontWeight: 600, textAlign: "start" },
  name: {
    margin: 0,
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    fontWeight: 600,
    lineClamp: 1,
    textAlign: "start",
  },
  title: {
    margin: 0,
    paddingInline: space.gutter,
    paddingBottom: space.glyphLabel,
    textAlign: "start",
  },
  fold: { marginInlineStart: -space.control },
  button: {
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    width: sizes.target,
    height: sizes.target,
  },
  pressed: { opacity: opacities.pressed },
  disabled: { opacity: opacities.disabled },
});
