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
import { hostPath } from "../widget/host-path.ts";
import { WORK_ACTIVITY, workActivityName, workPropsJson } from "../widget/work-props.ts";
import type { WorkProps } from "../widget/work-props.ts";
import { appLink } from "./app-links.ts";
import { dimmedWork, workChange } from "./shown-work.ts";
import type { ShownWork } from "./shown-work.ts";

const STALE_AFTER_MS = 15 * 60_000;

const RENEW_MS = 10 * 60_000;

// WARNING: Voltra drops a stale date in the past, so dimming sets one a second ahead.
const STALE_NOW_MS = 1000;

const PREVIEW_SERVER = "preview";

let shown: ShownWork | undefined;

let lastLive: WorkProps | undefined;

let ended: string | undefined;

let queue: Promise<void> = Promise.resolve();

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
  ended = undefined;
  const props = workPropsJson(work);
  const next = { content: JSON.stringify(props), renewal };
  const change = workChange(shown, next);

  if (change === "none") return;
  shown = next;

  enqueue(async () => {
    const name = workActivityName(work.server);
    const active = isLiveActivityActive(name);

    if (change === "refresh" && !active) return;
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

  const dimmed = dimmedWork(shown);

  if (last === undefined || dimmed === undefined) return;
  const props = workPropsJson(last);
  shown = dimmed;

  enqueue(async () => {
    const name = workActivityName(last.server);

    if (!isLiveActivityActive(name)) return;
    await updateDynamicLiveActivity(name, props, { staleDate: Date.now() + STALE_NOW_MS });
  });
}

// WARNING: asking ActivityKit blocks the JS thread for milliseconds, and every inbox update lands here while idle.
function endActivity(server: string): void {
  if (ended === server) return;
  ended = server;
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
    ended = undefined;
  });
}
