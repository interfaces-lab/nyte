import { useState } from "react";
import { Button, ScrollView, Text, TextInput, View } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

const KEYS = { Esc: "\u001b", Tab: "\t", "Ctrl C": "\u0003", "↑": "\u001b[A" } as const;

/** The computer's terminals: one at a time, with a bar for the keys a phone lacks. */
export function TerminalsScreen() {
  const terminals = useLiveFold("terminals.list");
  const [shown, setShown] = useState(0);
  const terminal = terminals.rows[shown];
  if (terminal === undefined) {
    return <Button onPress={() => void hostCall("terminals.open", {})} title="New terminal" />;
  }
  const type = (text: string) => void hostCall("terminals.write", { id: terminal.id, text });
  return (
    <View style={{ flex: 1 }}>
      <Button onPress={() => setShown((shown + 1) % terminals.rows.length)} title={terminal.title} />
      <ScrollView>
        <Text style={{ fontFamily: "Menlo" }}>{terminal.detail}</Text>
      </ScrollView>
      {Object.entries(KEYS).map(([label, text]) => (
        <Button key={label} onPress={() => type(text)} title={label} />
      ))}
      <TextInput autoCapitalize="none" onSubmitEditing={({ nativeEvent }) => type(`${nativeEvent.text}\n`)} />
    </View>
  );
}
