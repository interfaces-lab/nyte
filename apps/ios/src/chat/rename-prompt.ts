import { Alert } from "react-native";

/** Asks for a chat's new title, and hands it on unless it is empty or the prompt was cancelled. */
export function promptChatTitle(current: string, onTitle: (title: string) => void): void {
  Alert.prompt(
    "Rename Chat",
    undefined,
    (entered) => {
      const title = entered?.trim() ?? "";

      if (title !== "") onTitle(title);
    },
    "plain-text",
    current,
  );
}
