import type { ResourcesSkill } from "@nyte-ai/sdk/server";
import { CONVERSATION_MENTION } from "../references/message-references.ts";
import type { MessageReference } from "../references/message-references.ts";
import { completionTrigger, findCommandArgument } from "./composer-document.ts";
import type { ComposerDocumentState } from "./composer-document.ts";
import { composerEnterAction } from "./composer-keys.ts";
import type { SuggestionFrecency } from "./composer-recent.ts";
import { fuzzyMatch } from "./composer-suggestion-ranking.ts";
import type {
  FileSuggestion,
  MentionRanking,
  MentionRecency,
  MentionSuggestion,
} from "./composer-suggestion-ranking.ts";
import type { ComposerCommand } from "./plugin-command.ts";

export interface ComposerSkill {
  readonly name: string;
  readonly description: string;
  readonly path: string;
  readonly scope?: ResourcesSkill["scope"];
}

export interface SkillSuggestion {
  readonly kind: "skill";
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: "skills";
  readonly skill: ComposerSkill;
  readonly recent?: true;
}

export interface PluginCommandSuggestion {
  readonly kind: "plugin-command";
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: "command";
  readonly command: ComposerCommand;
  readonly recent?: true;
}

export interface ArgumentSuggestion {
  readonly kind: "argument";
  readonly id: string;
  readonly label: string;
  readonly description: string;
  readonly icon: "command";
  readonly value: string;
}

export type ComposerSuggestion =
  | ArgumentSuggestion
  | PluginCommandSuggestion
  | SkillSuggestion
  | MentionSuggestion
  | FileSuggestion;

type SlashSuggestion = PluginCommandSuggestion | SkillSuggestion;

export type SuggestionToken =
  | {
      readonly kind: "mention" | "slash";
      readonly start: number;
      readonly end: number;
      readonly query: string;
    }
  | {
      readonly kind: "argument";
      readonly command: string;
      readonly start: number;
      readonly end: number;
      readonly query: string;
    };

export function argumentToken(
  document: ComposerDocumentState,
  commands: readonly ComposerCommand[],
): SuggestionToken | undefined {
  const argument = findCommandArgument(document.text, document.selectionStart);

  if (
    argument === undefined ||
    document.selectionStart !== document.selectionEnd ||
    !commands.some((candidate) => candidate.name === argument.command && candidate.completes === true)
  ) {
    return undefined;
  }

  return { kind: "argument", ...argument, end: document.text.length };
}

/** The token as the document holds it now; the rendered menu can trail typing by a frame. */
export function liveToken(
  document: ComposerDocumentState,
  menu: SuggestionToken,
  commands: readonly ComposerCommand[],
): SuggestionToken | undefined {
  if (menu.kind === "argument") {
    const argument = argumentToken(document, commands);

    return argument?.kind === "argument" &&
      argument.command === menu.command &&
      argument.start === menu.start
      ? argument
      : undefined;
  }

  const opener = menu.kind === "mention" && document.text[menu.start - 1] === "(" ? 1 : 0;
  const from = menu.start - opener;
  const token = completionTrigger(document.text.slice(from), document.selectionStart - from);

  if (
    token?.start !== opener ||
    document.selectionStart !== document.selectionEnd ||
    token.kind !== (menu.kind === "mention" ? "@" : "/") ||
    (token.kind === "@" && token.query.startsWith("file://"))
  ) {
    return undefined;
  }

  return { kind: menu.kind, start: menu.start, end: from + token.end, query: token.query };
}

function slashTier(query: string, label: string, description: string): number | undefined {
  if (query === "" || label === query) return 0;

  if (label.startsWith(query)) return 1;

  if (label.includes(query)) return 2;

  if (fuzzyMatch(query, label)) return 3;

  return description.includes(query) ? 4 : undefined;
}

export interface SuggestionSources {
  readonly commands: readonly ComposerCommand[];
  readonly skills: readonly ComposerSkill[];
  readonly mentions: MentionRanking;
  readonly hasConversationContext: boolean;
  readonly recency: MentionRecency;
  readonly frecency: SuggestionFrecency;
}

export function suggestionsFor(
  kind: Exclude<SuggestionToken["kind"], "argument">,
  rawQuery: string,
  sources: SuggestionSources,
): readonly ComposerSuggestion[] {
  if (kind === "mention") {
    return sources.mentions(rawQuery, sources.hasConversationContext, sources.recency);
  }
  const query = rawQuery.trim().toLocaleLowerCase();

  const listed: readonly SlashSuggestion[] = [
    ...sources.commands.map((command): SlashSuggestion => ({
      kind: "plugin-command",
      id: `plugin-command:${command.name}`,
      label: command.name,
      description: command.description,
      icon: "command",
      command,
    })),
    ...sources.skills.map((skill): SlashSuggestion => ({
      kind: "skill",
      id: `skill:${skill.name}`,
      label: skill.name,
      description: skill.description,
      icon: "skills",
      skill,
    })),
  ];

  return listed
    .flatMap((suggestion, order) => {
      const tier = slashTier(
        query,
        suggestion.label.toLocaleLowerCase(),
        suggestion.description.toLocaleLowerCase(),
      );

      return tier === undefined
        ? []
        : [{ suggestion, order, tier, weight: sources.frecency[suggestion.id] ?? -Infinity }];
    })
    .sort(
      (left, right) =>
        left.tier - right.tier || right.weight - left.weight || left.order - right.order,
    )
    .map(({ suggestion, weight }) =>
      query === "" && Number.isFinite(weight) ? { ...suggestion, recent: true } : suggestion,
    );
}

export function startsGroup(previous: ComposerSuggestion, next: ComposerSuggestion): boolean {
  const group = (suggestion: ComposerSuggestion): string =>
    "recent" in suggestion && suggestion.recent === true ? "recent" : suggestion.kind;

  return group(previous) !== group(next);
}

export function findQuery(
  text: string,
  query: string,
): { readonly start: number; readonly end: number } | undefined {
  const needle = query.trim().toLocaleLowerCase();
  const start = needle === "" ? -1 : text.toLocaleLowerCase().indexOf(needle);

  return start === -1 ? undefined : { start, end: start + needle.length };
}

export function descriptionExcerpt(description: string, query: string): string {
  const match = findQuery(description, query);

  if (match === undefined || match.start <= 36) return description;
  const start = Math.max(0, match.start - 24);

  return `${start === 0 ? "" : "…"}${description.slice(start)}`;
}

export function suggestionReference(
  suggestion: SkillSuggestion | MentionSuggestion | FileSuggestion,
): MessageReference {
  switch (suggestion.kind) {
    case "skill":
      return { kind: "skill", name: suggestion.skill.name, path: suggestion.skill.path };
    case "mention":
      return CONVERSATION_MENTION;
    case "file":
      return { kind: "file", file: suggestion.file };
    default: {
      const exhaustive: never = suggestion;

      return exhaustive;
    }
  }
}

export interface MenuState {
  readonly token: SuggestionToken | undefined;
  readonly active: string | undefined;
  readonly dismissed: SuggestionToken | undefined;
}

export const CLOSED_MENU: MenuState = { token: undefined, active: undefined, dismissed: undefined };

export type MenuEvent =
  | { readonly kind: "token"; readonly token: SuggestionToken | undefined }
  | { readonly kind: "dismiss" }
  | { readonly kind: "select"; readonly id: string };

const sameTrigger = (held: SuggestionToken | undefined, token: SuggestionToken): boolean =>
  held?.kind === token.kind && held.start === token.start;

export function nextMenu(menu: MenuState, event: MenuEvent): MenuState {
  switch (event.kind) {
    case "token": {
      const { token } = event;

      if (token === undefined) return CLOSED_MENU;

      if (sameTrigger(menu.dismissed, token)) return menu;

      return sameTrigger(menu.token, token) ? { ...menu, token } : { ...CLOSED_MENU, token };
    }
    case "dismiss":
      return { ...CLOSED_MENU, dismissed: menu.token ?? menu.dismissed };
    case "select":
      return menu.active === event.id ? menu : { ...menu, active: event.id };
    default: {
      const _exhaustive: never = event;

      return _exhaustive;
    }
  }
}

export interface MenuPosition {
  readonly index: number;
  readonly count: number;
}

export type MenuKey =
  | { readonly kind: "move"; readonly to: number }
  | { readonly kind: "pick" }
  | { readonly kind: "hold" }
  | { readonly kind: "close" }
  | { readonly kind: "pass" };

export function menuKey(
  key: Pick<
    KeyboardEvent,
    "key" | "keyCode" | "ctrlKey" | "shiftKey" | "altKey" | "metaKey" | "isComposing" | "repeat"
  >,
  position: MenuPosition,
): MenuKey {
  if (key.key === "Escape") return { kind: "close" };

  const down = key.key === "ArrowDown" || (key.ctrlKey && (key.key === "n" || key.key === "j"));
  const up = key.key === "ArrowUp" || (key.ctrlKey && (key.key === "p" || key.key === "k"));
  const count = Math.max(1, position.count);

  if (down || up) return { kind: "move", to: (position.index + (down ? 1 : -1) + count) % count };

  if (key.key === "Home" || key.key === "End") {
    return { kind: "move", to: key.key === "Home" ? 0 : count - 1 };
  }

  if (key.key === "PageDown" || key.key === "PageUp") {
    const to = position.index + (key.key === "PageDown" ? 8 : -8);

    return { kind: "move", to: Math.max(0, Math.min(count - 1, to)) };
  }
  const enter = composerEnterAction(key);

  if (enter === "submit" || (key.key === "Tab" && !key.shiftKey)) {
    return { kind: key.repeat ? "hold" : "pick" };
  }

  return enter === "submit-alternate" ? { kind: "hold" } : { kind: "pass" };
}

export type MenuPick =
  | { readonly kind: "accept"; readonly suggestion: ComposerSuggestion }
  | { readonly kind: "select"; readonly id: string }
  | { readonly kind: "hold" };

/**
 * When the shown rows trail the typed query, Enter accepts the active row only if the live
 * rows still hold it, and otherwise selects the first live row without accepting.
 */
export function pickFor(
  fresh: boolean,
  shown: readonly ComposerSuggestion[],
  active: string | undefined,
  live: () => readonly ComposerSuggestion[],
): MenuPick {
  const rows = fresh ? shown : live();
  const suggestion = rows.find((row) => row.id === active);

  if (suggestion !== undefined) return { kind: "accept", suggestion };

  const first = rows[0];

  return fresh || first === undefined ? { kind: "hold" } : { kind: "select", id: first.id };
}
