import { AccessibilityInfo, Keyboard } from "react-native";
import { Stack } from "expo-router/stack";
import { SdkError } from "@nyte-ai/sdk";
import type { Json } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { useClients } from "../computers/live.ts";
import type { HostClients } from "../computers/live.ts";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";

/** The desktop app's actions this phone asks a Mac to run. The desktop declares each in `APP_ACTIONS`. */
export type MacAction = "chat.open" | "file.open" | "url.open";

type ClientRow = NonNullable<ReturnType<HostClients["get"]>>;

/** A connected desktop app that offers an action, and how to ask it to run that action. */
export interface OpenOnMac {
  readonly name: string;
  open(input: () => Json | Promise<Json>): void;
}

/** The desktop app that runs `action` for this host, or undefined while none that offers it is connected. */
export function useOpenOnMac(action: MacAction): OpenOnMac | undefined {
  const { client, newerHost } = useHost();
  const rows = useClients(client) ?? new Map<string, ClientRow>();

  const mac = [...rows.values()]
    .filter((row) => row.kind === "app" && row.actions.some((offered) => offered.name === action))
    .toSorted((left, right) => right.since - left.since)[0];

  if (mac === undefined) return undefined;

  return {
    name: mac.name,
    open: (input) => void performOnMac({ client, mac, action, input, newerHost }),
  };
}

/** The Open on Mac item of a header ••• menu, or nothing while no Mac offers the action. */
export function openOnMacMenuAction(mac: OpenOnMac | undefined, input: () => Json | Promise<Json>) {
  if (mac === undefined) return null;

  return (
    <Stack.Toolbar.MenuAction
      icon="laptopcomputer"
      onPress={() => {
        Keyboard.dismiss();
        mac.open(input);
      }}
    >
      {`Open on ${mac.name}`}
    </Stack.Toolbar.MenuAction>
  );
}

function performOnMac({
  client,
  mac,
  action,
  input,
  newerHost,
}: {
  client: HostClient;
  mac: ClientRow;
  action: MacAction;
  input: () => Json | Promise<Json>;
  newerHost: boolean;
}): Promise<void> {
  return Promise.resolve()
    .then(input)
    .then((value) => client.client(mac.id).perform(action, value))
    .then(
      () => {
        haptic("success");
        AccessibilityInfo.announceForAccessibility(`Opened on ${mac.name}`);
      },
      (cause: unknown) => {
        haptic("error");
        toast.error(`Couldn't open on ${mac.name}`, describeOpenError(cause, mac, newerHost));
      },
    );
}

function describeOpenError(cause: unknown, mac: ClientRow, newerHost: boolean): string {
  if (!(cause instanceof SdkError)) {
    return cause instanceof Error ? cause.message : describeHostError(cause, newerHost);
  }

  if (cause.code === "denied") return cause.message;

  if (cause.code === "not_supported") return `Update Nyte on ${mac.name} to open things there.`;

  return describeHostError(cause, newerHost);
}
