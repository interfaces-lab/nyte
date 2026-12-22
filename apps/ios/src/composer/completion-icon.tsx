import { SvgXml } from "react-native-svg";
import completionIcons from "../../build/completion-icons.json";
import { sizes, useTheme } from "../ui/theme.ts";

type CompletionIconProps =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "command" | "skill" };

export function CompletionIcon(props: CompletionIconProps) {
  const theme = useTheme();
  const kind = props.kind === "file" && props.path.endsWith("/") ? "folder" : props.kind;

  return (
    <SvgXml
      xml={completionIcons[kind]}
      color={theme.secondaryLabel}
      width={sizes.glyphSlot}
      height={sizes.glyphSlot}
      accessible={false}
      pointerEvents="none"
    />
  );
}
