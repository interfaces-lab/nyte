import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { NyteMark } from "../computers/nyte-mark.tsx";
import { LitTile } from "./lit-tile.tsx";
import { providerLogos } from "./provider-logos.ts";
import type { Provider } from "./provider-logos.ts";
import type { RunState } from "./run-state.ts";
import { litTile, statusDot, useTheme } from "./theme.ts";
import type { Theme } from "./theme.ts";

const LOGO_SIZES: Record<Provider, number> = { claude: 16, openai: 20, gemini: 16 };

const NYTE_SIZE = 18;

const DOT_ROLES_BY_WANTING_STATE: Partial<Record<RunState, keyof Theme>> = {
  needsYou: "needsYou",
  working: "link",
  retrying: "warningInk",
  failed: "errorInk",
};

/**
 * A chat's tile: its model provider's mark on the provider's colour, or Nyte's on night when the
 * provider isn't known, and a dot at the top end while the chat works, waits on the person or
 * failed. `ring` is the colour behind the tile, so the dot's ring cuts it cleanly from the tile.
 */
export function ProviderTile({
  provider,
  status,
  ring,
}: {
  provider: Provider | undefined;
  status: RunState;
  ring?: string;
}) {
  const theme = useTheme();
  const dot = DOT_ROLES_BY_WANTING_STATE[status];

  return (
    <View style={styles.frame}>
      <LitTile tint={provider ?? "nyte"}>
        {provider === undefined ? (
          <NyteMark size={NYTE_SIZE} color={litTile.ink} />
        ) : (
          <ProviderLogo provider={provider} />
        )}
      </LitTile>
      {dot === undefined ? null : (
        <View
          pointerEvents="none"
          style={[
            styles.dot,
            { backgroundColor: theme[dot], borderColor: ring ?? theme.groupedCard },
          ]}
        />
      )}
    </View>
  );
}

function ProviderLogo({ provider }: { provider: Provider }) {
  const logo = providerLogos[provider];
  const size = LOGO_SIZES[provider];

  return (
    <Svg width={size} height={size} viewBox={logo.viewBox} accessible={false}>
      <Path d={logo.d} fill={litTile.ink} fillRule={logo.fillRule} clipRule={logo.fillRule} />
    </Svg>
  );
}

const DOT_OUTER = statusDot.size + statusDot.ring * 2;

const styles = StyleSheet.create({
  frame: { width: litTile.size, height: litTile.size },
  dot: {
    position: "absolute",
    top: -statusDot.overhang - statusDot.ring,
    right: -statusDot.overhang - statusDot.ring,
    width: DOT_OUTER,
    height: DOT_OUTER,
    borderRadius: DOT_OUTER / 2,
    borderWidth: statusDot.ring,
  },
});
