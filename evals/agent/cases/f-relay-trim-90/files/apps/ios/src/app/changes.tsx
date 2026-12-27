import { useState } from "react";
import { Button, Pressable, ScrollView, Text, View } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

const COLOURS = { "+": "#1a7f37", "-": "#cf222e", " ": "#57606a" } as const;

/** The changed files of a chat, each opening to its diff, with a way to undo one. */
export function ChangesScreen({ chat }: { chat: string }) {
  const files = useLiveFold(`changes.list/${chat}`);
  const [open, setOpen] = useState<string | null>(null);
  return (
    <ScrollView>
      {files.rows.map(({ id, title, detail }) => (
        <View key={id}>
          <Pressable onPress={() => setOpen(open === id ? null : id)}>
            <Text>{title}</Text>
          </Pressable>
          {open === id &&
            detail.split("\n").map((line, index) => (
              <Text key={index} style={{ color: COLOURS[line.startsWith("+") ? "+" : line.startsWith("-") ? "-" : " "] }}>
                {line}
              </Text>
            ))}
          {open === id && (
            <Button onPress={() => void hostCall("changes.undo", { chat, id })} title="Undo" />
          )}
        </View>
      ))}
    </ScrollView>
  );
}
