import { useQuery } from "@tanstack/react-query";
import type { UseQueryResult } from "@tanstack/react-query";
import type { Connection } from "@nyte-ai/sdk/connect";
import { useFolderOrHomeCatalogFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { first } from "@nyte-ai/sdk/server";
import type {
  ExtensionsListed,
  ResourcesCatalog,
  ResourcesSkill,
  WorkspaceFilesChange,
} from "@nyte-ai/sdk/server";
import {
  completionTrigger,
  createMentionRanking,
  fileReferenceText,
  mentionPaths,
  rankSlashChoices,
  skillReferenceText,
} from "@nyte-ai/sdk/view";
import type { CompletionTrigger, MentionPath, RankedMention } from "@nyte-ai/sdk/view";
import { describeError } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";

type Loaded<T> =
  | { readonly kind: "loading" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "ready"; readonly value: T };

/** A row of the `@` or `/` menu: a file or folder, a server command, or a skill. */
export type Suggestion =
  | {
      readonly kind: "file";
      readonly id: string;
      /** The file's name, or a folder's with its trailing `/`. */
      readonly label: string;
      /** The folder it's in, empty at the folder's root. */
      readonly description: string;
      readonly file: MentionPath;
    }
  | {
      readonly kind: "command";
      readonly id: string;
      readonly label: string;
      readonly description: string;
      readonly command: ExtensionsListed;
    }
  | {
      readonly kind: "skill";
      readonly id: string;
      readonly label: string;
      readonly description: string;
      readonly skill: ResourcesSkill;
    };

/** The menu for the word at the caret: what it completes and the rows it offers. */
export interface Completion {
  readonly trigger: CompletionTrigger;
  readonly list: Loaded<readonly Suggestion[]>;
}

export interface Completions {
  readonly completion: Completion | undefined;
  /** The server's commands, which a draft starting with `/name` runs instead of sending. */
  readonly commands: readonly ExtensionsListed[];
}

/** Where the composer completes from: the folder whose files and skills `@` and `/` offer. */
export interface CompletionSource {
  readonly folder: string | undefined;
}

const NO_COMMANDS: readonly ExtensionsListed[] = [];

type FileRanking = (rawQuery: string) => readonly RankedMention<MentionPath>[];

function fileRanking(listed: WorkspaceFilesChange): FileRanking {
  return createMentionRanking(mentionPaths(listed.root, listed.files ?? []));
}

/**
 * What `@` and `/` offer, as on the desktop: the server's commands from `commands.list`, read once,
 * the folder's skills from `catalog.watch`, which follows the folder, and its files from the
 * first `files.watch` event, read when `@` is first typed. They rank as the desktop's menu ranks them.
 */
export function useCompletions(
  connection: Connection,
  source: CompletionSource,
  draft: string,
  caret: number,
  enabled: boolean,
): Completions {
  const { host, epoch } = useHost();
  const folder = source.folder;
  const trigger = enabled ? completionTrigger(draft, Math.min(caret, draft.length)) : undefined;

  const commands = useQuery({
    queryKey: ["commands.list", host.id, epoch],
    queryFn: async () => (await connection.call("commands.list", {})).commands,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const catalog = useFolderOrHomeCatalogFeed(connection, folder);

  const files = useQuery({
    queryKey: ["files.watch", host.id, folder],
    queryFn: () => first(connection, "files.watch", { folder: folder ?? "" }),
    select: fileRanking,
    enabled: trigger?.kind === "@" && folder !== undefined,
    staleTime: 30_000,
  });

  const listed = commands.data ?? NO_COMMANDS;

  if (trigger === undefined) return { completion: undefined, commands: listed };

  return {
    commands: listed,
    completion: {
      trigger,
      list:
        trigger.kind === "@"
          ? fileSuggestions(folder, files, trigger.query)
          : slashSuggestions(commands, catalog, trigger.query),
    },
  };
}

function fileSuggestions(
  folder: string | undefined,
  query: UseQueryResult<FileRanking>,
  typed: string,
): Loaded<readonly Suggestion[]> {
  if (folder === undefined) {
    return { kind: "failed", message: "Choose a project to mention its files." };
  }

  switch (query.status) {
    case "pending":
      return { kind: "loading" };
    case "error":
      return { kind: "failed", message: describeError(query.error) };
    case "success":
      return { kind: "ready", value: query.data(typed).map(({ file }) => fileSuggestion(file)) };
    default: {
      const exhaustive: never = query;

      return exhaustive;
    }
  }
}

function fileSuggestion(file: MentionPath): Suggestion {
  const shown = file.displayPath.replace(/\/$/u, "");

  return {
    kind: "file",
    id: `file:${file.path}`,
    label: file.label,
    description: shown.slice(0, Math.max(0, shown.lastIndexOf("/"))),
    file,
  };
}

function slashSuggestions(
  commands: UseQueryResult<readonly ExtensionsListed[]>,
  catalog: FeedState<ResourcesCatalog>,
  typed: string,
): Loaded<readonly Suggestion[]> {
  if (commands.status === "error") {
    return { kind: "failed", message: describeError(commands.error) };
  }

  if (catalog.status === "error") return { kind: "failed", message: catalog.message };

  if (commands.status === "pending" || catalog.status !== "ready") return { kind: "loading" };

  const choices: readonly Suggestion[] = [
    ...commands.data.map((command): Suggestion => ({
      kind: "command",
      id: `command:${command.name}`,
      label: command.name,
      description: command.description,
      command,
    })),
    ...catalog.data.skills.map((skill): Suggestion => ({
      kind: "skill",
      id: `skill:${skill.name}`,
      label: skill.name,
      description: skill.description,
      skill,
    })),
  ];

  return { kind: "ready", value: rankSlashChoices(choices, typed) };
}

/** How a row reads in the menu: a command with its `/`, a file or skill by its name. */
export function suggestionLabel(suggestion: Suggestion): string {
  return suggestion.kind === "command" ? `/${suggestion.label}` : suggestion.label;
}

/** What the menu says instead of rows: while they load, why they didn't, or that none match. */
export function suggestionNotice(completion: Completion): string | undefined {
  const files = completion.trigger.kind === "@";

  switch (completion.list.kind) {
    case "loading":
      return files ? "Looking for files…" : "Loading commands and skills…";
    case "failed":
      return completion.list.message;
    case "ready":
      if (completion.list.value.length > 0) return undefined;

      return files ? "No matching files" : "No matching commands or skills";
    default: {
      const exhaustive: never = completion.list;

      return exhaustive;
    }
  }
}

function suggestionText(suggestion: Suggestion): string {
  switch (suggestion.kind) {
    case "command":
      return `/${suggestion.command.name}`;
    case "skill":
      return skillReferenceText(suggestion.skill);
    case "file":
      return fileReferenceText(suggestion.file);
    default: {
      const exhaustive: never = suggestion;

      return exhaustive;
    }
  }
}

/**
 * The draft with the word at `trigger` replaced by what the row names, written as the desktop
 * sends it, and the caret just past it and the space that follows.
 */
export function acceptSuggestion(
  draft: string,
  trigger: CompletionTrigger,
  suggestion: Suggestion,
): { readonly draft: string; readonly caret: number } {
  const before = draft.slice(0, trigger.start);
  const after = draft.slice(trigger.end);
  const text = suggestionText(suggestion);
  const spaced = /^[\s)]/u.test(after) ? text : `${text} `;

  return { draft: `${before}${spaced}${after}`, caret: before.length + spaced.length };
}
