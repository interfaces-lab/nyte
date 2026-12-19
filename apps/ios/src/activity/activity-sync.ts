import { useEffect, useState } from "react";
import { AppState } from "react-native";
import {
  isLiveActivityActive,
  startDynamicLiveActivity,
  stopLiveActivity,
  updateDynamicLiveActivity,
} from "@use-voltra/ios-client";
import { activeHostId } from "../computers/host-context.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { appLink } from "./app-links.ts";
import { hostPath } from "./host-path.ts";
import { WORK_ACTIVITY, workActivityName, workPropsJson } from "./work-props.ts";
import type { WorkProps } from "./work-props.ts";

const STALE_AFTER_MS = 15 * 60_000;

const RENEW_MS = 10 * 60_000;

// WARNING: Voltra drops a stale date in the past, so dimming sets one a second ahead.
const STALE_NOW_MS = 1000;

const PREVIEW_SERVER = "preview";

let shown: { readonly content: string; readonly renewal: number } | undefined;

let lastLive: WorkProps | undefined;

let queue: Promise<void> = Promise.resolve();

/**
 * Keeps the Lock Screen and Dynamic Island activity of `server`, the active server, in line with
 * `work` while the app runs. `work` is undefined until the server's feeds load, and the activity
 * waits for it.
 *
 * The activity goes stale, keeping its last chats and stopping its clocks, when `reachable` turns
 * false or when the app sits in the background for 15 minutes without an update. It ends when
 * nothing runs or waits, and when the hook unmounts because the app switched to another server or
 * no server is saved.
 */
export function useWorkActivity(
  server: string,
  work: WorkProps | undefined,
  reachable: boolean,
): void {
  const [renewal, setRenewal] = useState(0);

  useMountEffect(() => {
    const renew = () => setRenewal((previous) => previous + 1);

    const timer = setInterval(() => {
      if (AppState.currentState === "active") renew();
    }, RENEW_MS);

    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") renew();
    });

    return () => {
      clearInterval(timer);
      subscription.remove();
      if (activeHostId() !== server) endActivity(server);
    };
  });

  // oxlint-disable-next-line nyte-code/no-direct-effect -- starts, renews, dims and ends the native Live Activity
  useEffect(() => {
    if (!reachable) {
      dimActivity();

      return;
    }

    if (work !== undefined) showWork(work, renewal);
  }, [reachable, work, renewal]);
}

/** Starts the activity on made-up chats, for the development menu, under its own name. */
export function startActivityPreview(kind: "needsYou" | "working"): void {
  const now = Math.floor(Date.now() / 1000);
  const chat = { chat: "preview", title: "Live Activity preview" };
  const work: WorkProps =
    kind === "working"
      ? {
          server: PREVIEW_SERVER,
          waiting: [],
          working: [{ ...chat, since: now - 60 }],
          waitingCount: 0,
          workingCount: 1,
        }
      : {
          server: PREVIEW_SERVER,
          waiting: [{ ...chat, kind: "question" }],
          working: [],
          waitingCount: 1,
          workingCount: 0,
        };

  enqueue(async () => {
    await startDynamicLiveActivity(WORK_ACTIVITY, workPropsJson(work), {
      activityName: workActivityName(PREVIEW_SERVER),
      deepLinkUrl: appLink(""),
      staleDate: Date.now() + STALE_AFTER_MS,
    });
  });
}

export function stopActivityPreview(): void {
  enqueue(async () => {
    const name = workActivityName(PREVIEW_SERVER);

    if (isLiveActivityActive(name)) await stopLiveActivity(name, { dismissalPolicy: "immediate" });
  });
}

function showWork(work: WorkProps, renewal: number): void {
  if (work.waitingCount + work.workingCount === 0) {
    endActivity(work.server);

    return;
  }

  lastLive = work;
  const props = workPropsJson(work);
  const content = JSON.stringify(props);
  const previous = shown;

  if (previous?.content === content && previous.renewal === renewal) return;
  shown = { content, renewal };

  enqueue(async () => {
    const name = workActivityName(work.server);
    const active = isLiveActivityActive(name);

    if (previous?.content === content && !active) return;
    const staleDate = Date.now() + STALE_AFTER_MS;

    if (active) {
      await updateDynamicLiveActivity(name, props, { staleDate });

      return;
    }

    await startDynamicLiveActivity(WORK_ACTIVITY, props, {
      activityName: name,
      deepLinkUrl: appLink(hostPath(work.server)),
      staleDate,
    });
  });
}

function dimActivity(): void {
  const last = lastLive;

  if (last === undefined) return;
  const props = workPropsJson(last);
  const content = JSON.stringify(["stale", props]);

  if (shown?.content === content) return;
  shown = { content, renewal: -1 };

  enqueue(async () => {
    const name = workActivityName(last.server);

    if (!isLiveActivityActive(name)) return;
    await updateDynamicLiveActivity(name, props, { staleDate: Date.now() + STALE_NOW_MS });
  });
}

function endActivity(server: string): void {
  shown = undefined;
  lastLive = undefined;

  enqueue(async () => {
    const name = workActivityName(server);

    if (isLiveActivityActive(name)) await stopLiveActivity(name, { dismissalPolicy: "immediate" });
  });
}

function enqueue(task: () => Promise<void>): void {
  queue = queue.then(task).catch(() => {
    shown = undefined;
  });
}
