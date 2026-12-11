import { useState } from "react";
import type { ActivityAction, ActivityRecord, IdChat } from "@nyte-ai/sdk/server";
import type { ActivityActInput, ActivityOrigin } from "./approval-tray.tsx";

export type SecretDays = 1 | 3 | 7 | 30 | null;

export interface OpenSecretRequest {
  readonly id: string;
  readonly chatId: IdChat | undefined;
  readonly label: string;
  readonly reason: string;
  readonly url: string | null;
  readonly actions: readonly ActivityAction[];
}

export interface SecretRequest {
  readonly request: OpenSecretRequest;
  readonly origin?: ActivityOrigin;
}

const DISMISS_ACTION_IDS = new Set(["skip", "dismiss", "decline", "cancel", "deny"]);

function parseSecretPayload(
  msg: string | undefined,
): { readonly label?: string; readonly reason?: string; readonly url?: string } | undefined {
  const trimmed = msg?.trim();
  if (trimmed === undefined || trimmed[0] !== "{") return undefined;

  try {
    const parsed: unknown = JSON.parse(trimmed);
    if (typeof parsed !== "object" || parsed === null) return undefined;
    const label = "label" in parsed && typeof parsed.label === "string" ? parsed.label : undefined;
    const reason =
      "reason" in parsed && typeof parsed.reason === "string" ? parsed.reason : undefined;
    const url = "url" in parsed && typeof parsed.url === "string" ? parsed.url : undefined;

    if (label === undefined && reason === undefined && url === undefined) return undefined;

    return { label, reason, url };
  } catch {
    return undefined;
  }
}

export function parseSecretRecord(record: ActivityRecord, origin?: ActivityOrigin): SecretRequest {
  const payload = parseSecretPayload(record.msg);
  const label = payload?.label?.trim() || record.title?.trim() || "Secret";
  const reason =
    payload?.reason?.trim() ?? (payload === undefined ? (record.msg?.trim() ?? "") : "");
  const url = record.url?.trim() || payload?.url?.trim() || null;

  return {
    request: {
      id: record.id,
      chatId: record.chat,
      label,
      reason,
      url,
      actions: record.actions ?? [],
    },
    ...(origin !== undefined ? { origin } : {}),
  };
}

export function secretDismissAction(
  actions: readonly ActivityAction[],
): ActivityAction | undefined {
  return actions.find((action) => DISMISS_ACTION_IDS.has(action.id.toLowerCase()));
}

function toError(cause: unknown, fallback: string): Error {
  if (cause instanceof Error) return cause;

  return new Error(typeof cause === "string" && cause.length > 0 ? cause : fallback);
}

export function useSaveSecret(onAct: (input: ActivityActInput) => Promise<void>) {
  const [isPending, setIsPending] = useState(false);
  const [isSuccess, setIsSuccess] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const mutate = (input: {
    readonly target: SecretRequest;
    readonly value: string;
    readonly days: SecretDays;
  }): void => {
    if (isPending || isSuccess) return;
    setIsPending(true);
    setError(null);

    void onAct({
      id: input.target.request.id,
      text: input.value,
      ...(input.days === null ? {} : { days: input.days }),
    })
      .then(
        () => {
          setIsSuccess(true);
        },
        (cause: unknown) => {
          setError(toError(cause, "Couldn't save secret."));
        },
      )
      .finally(() => {
        setIsPending(false);
      });
  };

  return { isPending, isSuccess, error, mutate };
}

export function useDismissSecret(
  onAct: (input: ActivityActInput) => Promise<void>,
  onDismiss?: (recordId: string) => void,
) {
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<Error | null>(null);

  const mutate = (target: SecretRequest): void => {
    if (isPending) return;
    const dismissAction = secretDismissAction(target.request.actions);

    if (dismissAction === undefined && onDismiss !== undefined) {
      onDismiss(target.request.id);

      return;
    }

    setIsPending(true);
    setError(null);

    const payload: ActivityActInput =
      dismissAction !== undefined
        ? { id: target.request.id, action: dismissAction.id }
        : { id: target.request.id, dismiss: true };

    void onAct(payload)
      .catch((cause: unknown) => {
        setError(toError(cause, "Couldn't dismiss secret request."));
      })
      .finally(() => {
        setIsPending(false);
      });
  };

  return { isPending, error, mutate };
}
