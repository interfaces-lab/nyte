import { useState } from "react";
import { Button, Text, TextInput, View } from "react-native";

import { hostCall } from "../relay/relay-socket";

const CODE_LENGTH = 6;

/** Pairs the phone with a computer by the code the computer shows. */
export function PairScreen({ onPaired }: { onPaired: (host: string) => void }) {
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const pair = async () => {
    const answer = await hostCall("pairing.start", { code });
    if (answer.kind === "failed") setProblem(answer.message);
    else onPaired(answer.text);
  };
  return (
    <View>
      <TextInput
        accessibilityLabel="Code"
        keyboardType="number-pad"
        maxLength={CODE_LENGTH}
        onChangeText={setCode}
        value={code}
      />
      {problem !== null && <Text accessibilityRole="alert">{problem}</Text>}
      <Button disabled={code.length < CODE_LENGTH} onPress={() => void pair()} title="Pair" />
    </View>
  );
}
