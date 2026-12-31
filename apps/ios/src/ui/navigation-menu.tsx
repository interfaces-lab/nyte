import type { ComponentProps } from "react";
import { Keyboard } from "react-native";
import { router } from "expo-router";
import type { Href } from "expo-router";
import { Stack } from "expo-router/stack";

/** A function, not a component: the toolbar keeps only children whose type is exactly its own items. */
export function pushMenuAction({
  href,
  ...properties
}: Omit<ComponentProps<typeof Stack.Toolbar.MenuAction>, "onPress"> & { href: Href }) {
  return (
    <Stack.Toolbar.MenuAction
      {...properties}
      onPress={() => {
        Keyboard.dismiss();
        router.push(href);
      }}
    />
  );
}
