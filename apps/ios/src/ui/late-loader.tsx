import { useState } from "react";
import { StyleSheet, View } from "react-native";
import { Loader } from "./loader.tsx";
import { iconSizes, useTheme } from "./theme.ts";
import { useMountEffect } from "./use-mount-effect.ts";

const SHOWN_AFTER_MS = 1000;

export function LateLoader({ label }: { label: string }) {
  const theme = useTheme();
  const [late, setLate] = useState(false);

  useMountEffect(() => {
    const timer = setTimeout(() => setLate(true), SHOWN_AFTER_MS);

    return () => clearTimeout(timer);
  });

  return (
    <View
      style={frame.centered}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
    >
      {late ? <Loader size={iconSizes.row} color={theme.secondaryLabel} /> : null}
    </View>
  );
}

const frame = StyleSheet.create({
  centered: { flexGrow: 1, alignItems: "center", justifyContent: "center" },
});
