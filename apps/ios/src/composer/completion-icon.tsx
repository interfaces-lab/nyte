import { useColorScheme } from "react-native";
import { SvgXml } from "react-native-svg";
import { platformColors } from "@nyte-ai/ui/platform-colors";
import completionIcons from "../../build/completion-icons.json";
import { sizes } from "../ui/theme.ts";

type CompletionIconProps =
  | { readonly kind: "file"; readonly path: string }
  | { readonly kind: "command" | "skill" };

/**
 * The icon a suggestion row leads with: a file, a folder, a command or a skill. The art keeps its own
 * margin inside its square, so it fills the row's whole glyph slot.
 */
export function CompletionIcon(props: CompletionIconProps) {
  const scheme = useColorScheme() === "dark" ? "dark" : "light";
  const kind = props.kind === "file" && props.path.endsWith("/") ? "folder" : props.kind;

  return (
    <SvgXml
      xml={completionIcons[kind]}
      color={platformColors[scheme].contentSecondary}
      width={sizes.glyphSlot}
      height={sizes.glyphSlot}
      accessible={false}
      pointerEvents="none"
    />
  );
}
