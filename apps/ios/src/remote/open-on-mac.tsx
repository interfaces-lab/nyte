import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Keyboard } from "react-native";
import { Stack } from "expo-router/stack";
import { css, html } from "react-strict-dom";
import { SdkError } from "@nyte-ai/sdk";
import type { Json } from "@nyte-ai/sdk";
import type { ClientConnection, ClientsStore } from "@nyte-ai/sdk/client";
import { describeHostError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { haptic } from "../ui/haptics.ts";
import { toast } from "../ui/toast.tsx";

/** The desktop app's actions this phone asks a Mac to run. The desktop declares each in `APP_ACTIONS`. */
export type MacAction = "chat.open" | "file.open" | "url.open";

type Clients = ReturnType<ClientsStore["snapshot"]>;

type ClientRow = NonNullable<ReturnType<Clients["get"]>>;

/** A connected desktop app that offers an action, and how to ask it to run that action. */
export interface OpenOnMac {
  readonly name: string;
  open(input: () => Json | Promise<Json>): void;
}

interface SharedClients {
  readonly subscribe: (listener: () => void) => () => void;
  readonly snapshot: () => Clients;
}

const NONE: Clients = new Map();

const shared = new WeakMap<ClientConnection, SharedClients>();

/** The desktop app that runs `action` for this host, or undefined while none that offers it is connected. */
export function useOpenOnMac(action: MacAction): OpenOnMac | undefined {
  const { client, newerHost } = useHost();
  const clients = sharedClients(client);
  const rows = useSyncExternalStore(clients.subscribe, clients.snapshot);

  const mac = [...rows.values()]
    .filter((row) => row.kind === "app" && row.actions.some((offered) => offered.name === action))
    .toSorted((left, right) => right.since - left.since)[0];

  if (mac === undefined) return undefined;

  return {
    name: mac.name,
    open: (input) => void perform(client, mac, action, input, newerHost),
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

/** A glass Open on Mac button that sits at the end of a `Bar`, or nothing while no Mac offers the action. */
export function OpenOnMacButton({
  action,
  input,
  scheme,
}: {
  action: MacAction;
  input: () => Json | Promise<Json>;
  scheme?: "dark";
}) {
  const mac = useOpenOnMac(action);

  if (mac === undefined) return null;

  return (
    <>
      <html.div style={styles.spacer} />
      <GlassButton
        label={`Open on ${mac.name}`}
        systemImage="laptopcomputer"
        iconOnly
        scheme={scheme}
        onPress={() => mac.open(input)}
      />
    </>
  );
}

function perform(
  client: ClientConnection,
  mac: ClientRow,
  action: MacAction,
  input: () => Json | Promise<Json>,
  newerHost: boolean,
): Promise<void> {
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

function sharedClients(client: ClientConnection): SharedClients {
  const known = shared.get(client);

  if (known !== undefined) return known;
  const listeners = new Set<() => void>();
  let store: ClientsStore | null = null;

  const clients: SharedClients = {
    subscribe(listener) {
      listeners.add(listener);
      store ??= client.clients.open();
      const stop = store.subscribe(listener);

      return () => {
        stop();

        if (!listeners.delete(listener) || listeners.size > 0) return;
        store?.close();
        store = null;
      };
    },
    snapshot: () => store?.snapshot() ?? NONE,
  };

  shared.set(client, clients);

  return clients;
}

const styles = css.create({
  spacer: { flexGrow: 1 },
});
