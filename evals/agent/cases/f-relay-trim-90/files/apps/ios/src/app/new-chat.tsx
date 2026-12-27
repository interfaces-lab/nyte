import { useState } from "react";
import { Button, Switch, Text, TextInput, View } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

/** Starts a chat in a folder, in a worktree of its own when asked. */
export function NewChatScreen({ onStarted }: { onStarted: (chat: string) => void }) {
  const folders = useLiveFold("folders.list");
  const [folder, setFolder] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [isWorktree, setWorktree] = useState(false);
  const start = async () => {
    const answer = await hostCall("chats.create", { folder, text, isWorktree });
    if (answer.kind === "ok") onStarted(answer.text);
  };
  return (
    <View>
      {folders.rows.map(({ id, title }) => (
        <Button key={id} onPress={() => setFolder(id)} title={id === folder ? `✓ ${title}` : title} />
      ))}
      <Text>Work in a worktree</Text>
      <Switch onValueChange={setWorktree} value={isWorktree} />
      <TextInput multiline onChangeText={setText} placeholder="What should Nyte do?" value={text} />
      <Button disabled={folder === null || text === ""} onPress={() => void start()} title="Start" />
    </View>
  );
}
