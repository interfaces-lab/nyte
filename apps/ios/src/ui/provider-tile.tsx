import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";
import { NyteMark } from "../computers/nyte-mark.tsx";
import { LitTile } from "./lit-tile.tsx";
import { NotificationDot } from "./notification-dot.tsx";
import { providerLogos } from "./provider-logos.ts";
import type { Provider } from "./provider-logos.ts";
import type { RunState } from "./run-state.ts";
import { litTile } from "./theme.ts";

const LOGO_SIZES: Record<Provider, number> = { claude: 16, openai: 20, gemini: 16 };

const NYTE_SIZE = 18;

/**
 * A chat's tile: its model provider's mark on the provider's colour, or Nyte's on night when the
 * provider isn't known. A pending request gets a dot on this tile.
 */
export function ProviderTile({
  provider,
  status,
  ring,
}: {
  provider: Provider | undefined;
  status?: RunState;
  ring?: string;
}) {
  return (
    <View style={styles.frame}>
      <LitTile tint={provider ?? "nyte"}>
        {provider === undefined ? (
          <NyteMark size={NYTE_SIZE} color={litTile.ink} />
        ) : (
          <ProviderLogo provider={provider} />
        )}
      </LitTile>
      {status === "needsYou" ? <NotificationDot ring={ring} /> : null}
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

const styles = StyleSheet.create({
  frame: { width: litTile.size, height: litTile.size },
});
