import { View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { Bar } from "../ui/layout.tsx";
import { Button } from "../ui/button.tsx";
import { textStyles, textTones } from "../ui/theme.ts";

export function SubagentBar({
  running,
  stopping,
  onOpenParent,
  onStop,
}: {
  running: boolean;
  stopping: boolean;
  onOpenParent: () => void;
  onStop: () => void;
}) {
  const insets = useSafeAreaInsets();

  return (
    <View style={{ paddingBottom: insets.bottom }}>
      <Bar>
        <html.span style={[textStyles.content, textTones.secondary, styles.note]}>
          Runs on its own
        </html.span>
        {running ? (
          <Button
            label={stopping ? "Stopping…" : "Stop"}
            variant="secondary"
            size="card"
            fit
            destructive
            busy={stopping}
            onPress={onStop}
          />
        ) : null}
        <Button label="Open Parent" size="card" fit onPress={onOpenParent} />
      </Bar>
    </View>
  );
}

const styles = css.create({
  note: { flexGrow: 1, flexShrink: 1, flexBasis: 0, minWidth: 0, textAlign: "start" },
});
