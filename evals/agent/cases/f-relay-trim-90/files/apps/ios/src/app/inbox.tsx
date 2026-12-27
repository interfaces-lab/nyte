import { useMemo, useState } from "react";
import { FlatList, Pressable, RefreshControl, Text, TextInput } from "react-native";

import { useLiveFold } from "../live/use-live-fold";
import { hostCall } from "../relay/relay-socket";

/** The chats, those that wait for an answer first, with a search. */
export function InboxScreen({ onOpen }: { onOpen: (chat: string) => void }) {
  const chats = useLiveFold("chats.list");
  const [query, setQuery] = useState("");
  const [isRefreshing, setRefreshing] = useState(false);
  const shown = useMemo(
    () =>
      chats.rows
        .filter(({ title }) => title.toLowerCase().includes(query.toLowerCase()))
        .toSorted((a, b) => Number(b.detail === "waiting") - Number(a.detail === "waiting")),
    [chats.rows, query],
  );
  const refresh = async () => {
    setRefreshing(true);
    await hostCall("chats.sync", {});
    setRefreshing(false);
  };
  return (
    <FlatList
      ListHeaderComponent={<TextInput onChangeText={setQuery} placeholder="Search" value={query} />}
      data={shown}
      refreshControl={<RefreshControl onRefresh={() => void refresh()} refreshing={isRefreshing} />}
      renderItem={({ item }) => (
        <Pressable onPress={() => onOpen(item.id)}>
          <Text>{item.title}</Text>
          {item.detail === "waiting" && <Text>Needs an answer</Text>}
        </Pressable>
      )}
    />
  );
}
