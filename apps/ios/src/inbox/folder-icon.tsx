import { View } from "react-native";
import { SymbolView } from "expo-symbols";
import { NotificationDot } from "../ui/notification-dot.tsx";
import { iconSizes, sizes, useTheme } from "../ui/theme.ts";

/** A fixed icon frame keeps the badge on the folder as its neighboring text grows. */
export function FolderIcon({
  unavailable,
  waiting,
  compact,
}: {
  unavailable: boolean;
  waiting: boolean;
  compact?: boolean;
}) {
  const theme = useTheme();
  const size = compact ? iconSizes.row : sizes.glyphSlot;

  return (
    <View
      style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}
      accessibilityElementsHidden
    >
      <SymbolView
        name={unavailable ? "folder.badge.questionmark" : "folder.fill"}
        size={size}
        weight="regular"
        tintColor={unavailable ? theme.tertiaryLabel : theme.link}
      />
      {waiting ? <NotificationDot symbol ring={compact ? theme.elevated : undefined} /> : null}
    </View>
  );
}
