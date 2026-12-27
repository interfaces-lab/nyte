import { Alert, Pressable, Text, View } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

/** The paired computers. A long press forgets one. */
export function HostsScreen({ onOpen }: { onOpen: (host: string) => void }) {
  const hosts = useLiveFold("hosts.list");
  const forget = (id: string, title: string) =>
    Alert.alert(`Forget ${title}?`, "You can pair with it again.", [
      { text: "Cancel", style: "cancel" },
      { text: "Forget", style: "destructive", onPress: () => void hostCall("hosts.forget", { id }) },
    ]);
  return (
    <View>
      {hosts.rows.map(({ id, title, detail }) => (
        <Pressable key={id} onLongPress={() => forget(id, title)} onPress={() => onOpen(id)}>
          <Text>{title}</Text>
          <Text>{detail === "online" ? "Connected" : `Last seen ${detail}`}</Text>
        </Pressable>
      ))}
    </View>
  );
}
