import { useEffect, useSyncExternalStore } from "react";
import { AppState } from "react-native";
import Constants from "expo-constants";
import {
  addPushTokenListener,
  getDevicePushTokenAsync,
  getPermissionsAsync,
  PermissionStatus,
  requestPermissionsAsync,
} from "expo-notifications";
import { getDynamicLiveActivityAttributesType } from "@use-voltra/ios";
import {
  addVoltraListener,
  getLiveActivityPushToStartToken,
  getLiveActivityPushTokens,
} from "@use-voltra/ios-client";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState } from "@nyte-ai/sdk/react";
import type { Params, PushEnvironment } from "@nyte-ai/sdk/server";
import { useHost } from "../computers/host-context.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { appLink } from "./app-links.ts";
import { hostPath } from "./host-path.ts";
import { WORK_ACTIVITY, workActivityName } from "./work-props.ts";

interface PushTokens {
  readonly device: string | undefined;
  readonly start: string | undefined;
  readonly activities: ReadonlyMap<string, string>;
}

let tokens: PushTokens = { device: undefined, start: undefined, activities: new Map() };

const listeners = new Set<() => void>();

let collecting = false;

let askedForAlerts = false;

const registered = new WeakMap<Connection, string>();

/**
 * Tells the active server where to push, and holds `push.foreground` while the app is in front,
 * when the app shows the same things itself. `push.register` takes the bundle id, the APNs
 * environment the build was signed for, the device token for alerts, the push-to-start token, and
 * this server's running Live Activity's token; it is sent again whenever one of them changes. A
 * server without an APNs key takes it and sends nothing. A failed call changes nothing in the app.
 */
export function usePushRegistration(): void {
  const { connection, host } = useHost();
  const open = useConnectionState(connection).kind === "open";
  const current = useSyncExternalStore(subscribe, () => tokens);
  const foreground = useSyncExternalStore(subscribeAppState, inForeground);

  useMountEffect(collectTokens);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- asks iOS for alerts and the device token once the paired server answers
  useEffect(() => {
    if (open) askForAlerts();
  }, [open]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- sends the server the tokens iOS gave the app, again when one changes
  useEffect(() => {
    if (!open) return;
    const params = registerParams({ server: host.id, tokens: current });
    const before = registered.get(connection);

    if (params === undefined) {
      if (before === undefined) return;
      registered.delete(connection);
      void connection.call("push.unregister", {}).catch(() => undefined);

      return;
    }

    const key = JSON.stringify(params);

    if (before === key) return;

    void connection.call("push.register", params).then(
      () => registered.set(connection, key),
      () => undefined,
    );
  }, [open, current, host.id, connection]);

  // oxlint-disable-next-line nyte-code/no-direct-effect -- holds push.foreground while the app is in front
  useEffect(() => {
    if (!foreground) return;
    const controller = new AbortController();
    void holdForeground(connection, controller.signal);

    return () => controller.abort();
  }, [foreground, connection]);
}

function registerParams({
  server,
  tokens: { device, start, activities },
}: {
  server: string;
  tokens: PushTokens;
}): Params<"push.register"> | undefined {
  const target = pushTarget();
  const activity = activities.get(workActivityName(server));

  if (target === undefined || (device ?? start ?? activity) === undefined) return undefined;

  return {
    ...target,
    ...(device === undefined ? {} : { token: device }),
    ...(activity === undefined ? {} : { activity_token: activity }),
    ...(start === undefined
      ? {}
      : {
          start_token: start,
          attributes_type: getDynamicLiveActivityAttributesType(WORK_ACTIVITY),
          attributes: { name: workActivityName(server), deepLinkUrl: appLink(hostPath(server)) },
        }),
  };
}

function pushTarget(): { topic: string; environment: PushEnvironment } | undefined {
  const config = Constants.expoConfig;
  const topic = config?.ios?.bundleIdentifier;
  const environment: unknown = config?.extra?.["pushEnvironment"];

  if (topic === undefined) return undefined;

  switch (environment) {
    case "sandbox":
    case "production":
      return { topic, environment };
    default:
      return undefined;
  }
}

async function holdForeground(connection: Connection, signal: AbortSignal): Promise<void> {
  const events = connection.watch("push.foreground", {}, { signal })[Symbol.asyncIterator]();
  let next = await events.next().catch(() => undefined);

  while (next?.done === false) next = await events.next().catch(() => undefined);
}

function collectTokens(): void {
  if (collecting) return;
  collecting = true;

  addVoltraListener("activityPushToStartTokenReceived", (event) => {
    change({ start: event.pushToStartToken });
  });
  addVoltraListener("activityTokenReceived", (event) => {
    setActivityToken(event.activityName, event.pushToken);
  });
  addVoltraListener("stateChange", (event) => {
    if (event.activityState === "ended" || event.activityState === "dismissed") {
      setActivityToken(event.activityName, undefined);
    }
  });
  addPushTokenListener((token) => {
    if (token.type === "ios" && typeof token.data === "string") change({ device: token.data });
  });

  void getLiveActivityPushToStartToken().then(
    (start) => {
      if (start !== null && tokens.start === undefined) change({ start });
    },
    () => undefined,
  );
  void getLiveActivityPushTokens().then(
    (running) => {
      for (const { activityName, pushToken } of running) {
        if (!tokens.activities.has(activityName)) setActivityToken(activityName, pushToken);
      }
    },
    () => undefined,
  );
}

function askForAlerts(): void {
  if (askedForAlerts) return;
  askedForAlerts = true;

  void (async () => {
    const permission = await getPermissionsAsync();

    if (permission.status === PermissionStatus.UNDETERMINED && permission.canAskAgain) {
      await requestPermissionsAsync({
        ios: { allowAlert: true, allowSound: true, allowBadge: false },
      });
    }

    const token = await getDevicePushTokenAsync();

    if (token.type === "ios" && typeof token.data === "string") change({ device: token.data });
  })().catch(() => undefined);
}

function setActivityToken(name: string, token: string | undefined): void {
  if (tokens.activities.get(name) === token) return;
  const activities = new Map(tokens.activities);

  if (token === undefined) activities.delete(name);
  else activities.set(name, token);

  change({ activities });
}

function change(next: Partial<PushTokens>): void {
  tokens = { ...tokens, ...next };

  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

/**
 * Whether the app holds `push.foreground`: anything but the background. A sheet, Face ID or
 * Control Center over the app leaves it held, so coming back from them restarts nothing.
 */
export function inForeground(): boolean {
  return AppState.currentState !== "background";
}

function subscribeAppState(onChange: () => void): () => void {
  const subscription = AppState.addEventListener("change", onChange);

  return () => subscription.remove();
}
