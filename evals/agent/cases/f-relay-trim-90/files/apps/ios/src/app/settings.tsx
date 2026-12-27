import * as LocalAuthentication from "expo-local-authentication";
import * as Notifications from "expo-notifications";
import { useState } from "react";
import { Linking, Switch, Text, View } from "react-native";

import { hostCall } from "../relay/relay-socket";

/** Notifications, and the Face ID lock. */
export function SettingsScreen() {
  const [isNotified, setNotified] = useState(false);
  const [isLocked, setLocked] = useState(false);
  const notify = async (wanted: boolean) => {
    if (!wanted) return setNotified(false);
    const { granted, canAskAgain } = await Notifications.requestPermissionsAsync();
    if (!granted && !canAskAgain) return Linking.openSettings();
    if (!granted) return undefined;
    const token = await Notifications.getExpoPushTokenAsync();
    await hostCall("push.register", { token: token.data });
    return setNotified(true);
  };
  const lock = async (wanted: boolean) => {
    const { success } = await LocalAuthentication.authenticateAsync();
    if (success) setLocked(wanted);
  };
  return (
    <View>
      <Text>Notify me when a chat needs an answer</Text>
      <Switch onValueChange={(wanted) => void notify(wanted)} value={isNotified} />
      <Text>Ask for Face ID when Nyte opens</Text>
      <Switch onValueChange={(wanted) => void lock(wanted)} value={isLocked} />
    </View>
  );
}
