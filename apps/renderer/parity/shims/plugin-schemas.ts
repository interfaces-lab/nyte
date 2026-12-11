// oxlint-disable typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- Minimal parity shim for deleted @nyte-ai/plugin schema subpaths.

import { isJsonObject, standard } from "./schema.ts";

export const PERMISSIONS = "permissions";
export const APPROVAL_POLICIES = [
  { value: "ask", title: "Ask first", badge: "Asks before commands, file edits and other tools" },
  {
    value: "auto-edit",
    title: "Auto-edit",
    badge: "Edits workspace files, asks before commands and other tools",
  },
  { value: "full", title: "Full access", badge: "Runs every tool without asking" },
] as const;

export const APPROVAL_ACTIONS = [
  { action: "once", label: "Allow once" },
  { action: "session", label: "Allow for this session" },
  { action: "deny", label: "Deny" },
] as const;

export function approvalPrompt(current: {
  readonly tool: string;
  readonly reason: string;
  readonly class: {
    readonly kind: string;
    readonly command?: string;
    readonly path?: string;
    readonly title?: string;
    readonly label?: string;
  };
}): { readonly title: string; readonly detail: string } {
  const subject = current.class;

  switch (subject.kind) {
    case "shell":
      return { title: "Run this command?", detail: subject.command ?? "" };
    case "edit":
      return {
        title: current.reason === "outside" ? "Edit outside the workspace?" : "Edit this file?",
        detail: subject.path ?? "",
      };
    case "read":
    case "list":
      return { title: `Use ${current.tool}?`, detail: subject.path ?? "" };
    case "delegate":
      return { title: `Use ${current.tool}?`, detail: subject.title ?? "" };
    case "custom":
      return { title: `Use ${current.tool}?`, detail: subject.label ?? "" };
    default:
      return { title: `Use ${current.tool}?`, detail: "" };
  }
}

export const approval = { kind: "ask/approval", state: standard() } as const;

export function openApprovals(
  view:
    | {
        readonly parts?: readonly {
          readonly id: string;
          readonly partKind: string;
          readonly status: { readonly kind: string };
          readonly state: unknown;
        }[];
      }
    | undefined,
) {
  return (view?.parts ?? []).flatMap((part) => {
    if (part.partKind !== approval.kind || part.status.kind !== "live") return [];
    if (!isJsonObject(part.state) || part.state["decision"] !== null) return [];

    const tool = typeof part.state["tool"] === "string" ? part.state["tool"] : "";
    const reason = typeof part.state["reason"] === "string" ? part.state["reason"] : "tool";

    return [
      {
        part: part.id,
        tool,
        class: part.state["class"] as Record<string, unknown>,
        reason,
      },
    ];
  });
}

export const QUESTION_TOOL = "question";
export const question = { kind: "ask/question", state: standard() } as const;
export const questionParameters = standard();
export const answerInput = standard();

export function readQuestion(part: { readonly state: unknown }) {
  if (!isJsonObject(part.state) || !Array.isArray(part.state["questions"])) return null;

  return part.state as {
    readonly call: string;
    readonly questions: readonly {
      readonly question: string;
      readonly header: string;
      readonly options: readonly { readonly label: string; readonly description: string }[];
      readonly multiple?: boolean;
    }[];
    readonly phase:
      | { readonly kind: "asking" }
      | { readonly kind: "open"; readonly head: string }
      | {
          readonly kind: "answered";
          readonly answers: readonly (readonly string[])[];
          readonly head: string | null;
        }
      | { readonly kind: "skipped"; readonly late: boolean };
  };
}

export function openQuestions(
  view:
    | {
        readonly parts?: readonly {
          readonly id: string;
          readonly partKind: string;
          readonly status: { readonly kind: string };
          readonly state: unknown;
        }[];
      }
    | undefined,
) {
  return (view?.parts ?? []).flatMap((part) => {
    if (part.partKind !== question.kind || part.status.kind !== "live") return [];
    const read = readQuestion(part);

    if (read === null || (read.phase.kind !== "asking" && read.phase.kind !== "open")) return [];

    return [{ part: part.id, questions: read.questions, late: read.phase.kind === "open" }];
  });
}

export function findQuestionPart<
  P extends { readonly partKind: string; readonly state: unknown },
>(parts: readonly P[], call: string): P | undefined {
  return parts.find(
    (part) => part.partKind === question.kind && isJsonObject(part.state) && part.state["call"] === call,
  );
}

export const SECRET_TOOL = "request_secret";
export const SAVE_SECRET_COMMAND = "secret-save";
export const REMOVE_SECRET_COMMAND = "secret-remove";
export const SAVED_SECRETS = "secrets.saved";
export const secret = { kind: "ask/secret", state: standard() } as const;
export const secretParameters = standard();

export function readSecret(part: { readonly state: unknown }) {
  if (!isJsonObject(part.state) || typeof part.state["name"] !== "string") return null;

  return part.state as {
    readonly call: string;
    readonly name: string;
    readonly label: string;
    readonly reason: string;
    readonly url: string | null;
    readonly phase:
      | { readonly kind: "asking" }
      | { readonly kind: "open"; readonly head: string }
      | {
          readonly kind: "saved";
          readonly path: string;
          readonly expiresAt: number | null;
          readonly head: string | null;
        }
      | { readonly kind: "skipped"; readonly late: boolean };
  };
}

export function openSecretRequests(
  view:
    | {
        readonly parts?: readonly {
          readonly id: string;
          readonly partKind: string;
          readonly status: { readonly kind: string };
          readonly state: unknown;
        }[];
      }
    | undefined,
) {
  return (view?.parts ?? []).flatMap((part) => {
    if (part.partKind !== secret.kind || part.status.kind !== "live") return [];
    const read = readSecret(part);

    if (read === null || (read.phase.kind !== "asking" && read.phase.kind !== "open")) return [];

    return [
      {
        part: part.id,
        name: read.name,
        label: read.label,
        reason: read.reason,
        url: read.url,
        late: read.phase.kind === "open",
      },
    ];
  });
}

export const WEB_SEARCH_TOOL = "web_search";
export const WEB_FETCH_TOOL = "web_fetch";
export const searchParameters = standard();
export const searchOutput = standard();
export const fetchParameters = standard();

const BROWSER_TOOLS = new Set([
  "browser_open",
  "browser_snapshot",
  "browser_click",
  "browser_type",
  "browser_press",
  "browser_scroll",
  "browser_wait",
  "browser_console",
  "browser_capture",
  "browser_evaluate",
]);

export function readBrowserStep(name: string, args: unknown) {
  if (!BROWSER_TOOLS.has(name) || !isJsonObject(args)) return null;

  return { tool: name, args };
}

export const CODEMODE_TOOL = "codemode";
export const codemodeParameters = standard();

export const CANVAS_RENDER_TOOL = "canvas_render";
export const CANVAS_RUNTIME = "nyte-parity";
export const CANVAS_VARIABLES: readonly string[] = [];
export const canvas = { kind: "canvas/view", state: standard() } as const;
export function sanitizeCanvasVariables(vars: Record<string, string>): Record<string, string> {
  return vars;
}
export function actResult() {
  return {};
}
export function hostContextChangedNotification() {
  return {};
}
export function openLinkResult() {
  return {};
}
export function partStateNotification() {
  return {};
}
export function readShellMessage() {
  return null;
}
export function renderNotification() {
  return {};
}

export const ALERT_SETTING = "desktop.alerts";
export const ALERT_OFFERS = ["waiting", "done", "failed"] as const;

export const DESIGN_ATTRIBUTE = "data-nyte-design";
export const SpanType = {};
export function spanKey(span: { readonly start: number; readonly end: number }): string {
  return `${String(span.start)}:${String(span.end)}`;
}
export function readBoardMessage(): null {
  return null;
}
export function textDigest(input: string): string {
  return String(input.length);
}
