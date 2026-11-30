import { Alert } from "react-native";

export const MERGE_PROMPT =
  "Squash these changes into one commit and merge the branch into its base. If this work isn't on a branch, ask me first. Report the result.";

export function confirmMergeRequest({
  host,
  onSend,
  onEdit,
}: {
  host: string;
  onSend: () => void;
  onEdit?: () => void;
}) {
  Alert.alert(
    "Ask to Merge?",
    `The agent on ${host} squashes these changes and merges the branch into its base.`,
    [
      { text: "Cancel", style: "cancel" },
      ...(onEdit === undefined ? [] : [{ text: "Edit Message", onPress: onEdit }]),
      { text: "Ask to Merge", style: "default", isPreferred: true, onPress: onSend },
    ],
  );
}
