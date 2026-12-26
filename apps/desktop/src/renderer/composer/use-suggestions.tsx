import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { Popover } from "@nyte-ai/ui/popover";
import { PreviewCard, PreviewCardContent } from "@nyte-ai/ui/preview-card";
import { Row } from "@nyte-ai/ui/row";
import {
  Fragment,
  useDeferredValue,
  useId,
  useLayoutEffect,
  // oxlint-disable-next-line no-restricted-imports -- the compiler skips memoizing the file index because later closures capture it, so it would rebuild on every keystroke
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement, RefObject } from "react";
import type { MentionFile } from "../lib/use-folder-files.ts";
import type { ExtensionsListed, ResourcesSkill } from "@nyte-ai/sdk/server";
import { Icon } from "@nyte-ai/ui/icon";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import type { ComposerCompletion } from "./draft-document.ts";
import type { ComposerDocumentState } from "@nyte-ai/sdk/view";
import type { ComposerComboboxState, ComposerEditorHandle } from "./editor.tsx";
import { rememberSuggestion, useRecentSuggestions, useSuggestionFrecency } from "./recent-picks.ts";
import { createMentionSuggestionRanking, knownMentionFiles } from "./suggestion-ranking.ts";
import { activeEditorFile } from "../workbench/model.ts";
import { workbench } from "../workbench/store.ts";
import {
  argumentToken,
  CLOSED_MENU,
  descriptionExcerpt,
  findQuery,
  liveToken,
  menuKey,
  nextMenu,
  pickFor,
  startsGroup,
  suggestionReference,
  suggestionsFor,
} from "./suggestion-menu.ts";
import type {
  ArgumentSuggestion,
  ComposerSuggestion,
  SuggestionSources,
  SuggestionToken,
} from "./suggestion-menu.ts";
import { mentionPreviewRows } from "./mention-preview.ts";
import { sameReference } from "../shared/message-references.ts";
import type { MessageReference } from "../shared/message-references.ts";
import { composerStyles } from "./composer.stylex.ts";
import { composerEnterAction } from "./key-bindings.ts";

const NONE: readonly never[] = [];

const NYTE_COMMAND_OWNERS = new Set(["", "server", "rename", "web"]);

type ComposerSource<T> =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly data: T };

export type ComposerSuggestionCatalog = ComposerSource<{
  readonly commands: readonly ExtensionsListed[];
  readonly skills: readonly ResourcesSkill[];
}> & {
  /** Reads the commands again, which an extension can add to at any time. */
  readonly load?: () => void;
};

export type ComposerMentionFiles = ComposerSource<readonly MentionFile[]> & {
  readonly load?: () => void;
};

export function composerSource<T>(data: T | undefined, failed: boolean): ComposerSource<T> {
  if (data !== undefined) return { status: "ready", data };

  return failed ? { status: "error" } : { status: "loading" };
}

function HighlightedSuggestionText({
  text,
  query,
}: {
  readonly text: string;
  readonly query: string;
}): ReactElement {
  const match = findQuery(text, query);

  if (match === undefined) return <>{text}</>;

  return (
    <>
      {text.slice(0, match.start)}
      <span {...props(intent.primary, composerStyles.suggestionMatch)}>
        {text.slice(match.start, match.end)}
      </span>
      {text.slice(match.end)}
    </>
  );
}

function MentionPathPreview({ file }: { readonly file: MentionFile }): ReactElement {
  const rows = mentionPreviewRows(file);

  return (
    <div {...props(composerStyles.suggestionPreviewPath)}>
      {rows.map((row, depth) => (
        <Row
          key={`${String(depth)}:${row.label}`}
          xstyle={[
            text.base,
            composerStyles.suggestionPreviewPathRow,
            depth < rows.length - 1 && composerStyles.suggestionPreviewPathFolder,
          ]}
        >
          {Array.from({ length: depth }, (_, level) => (
            <span key={level} aria-hidden="true" {...props(composerStyles.suggestionPreviewGuide)}>
              <span {...props(composerStyles.suggestionPreviewGuideLine, hairline.inlineStart)} />
            </span>
          ))}
          <Row.Leading aria-hidden="true">
            {row.kind === "file" ? (
              <FileTypeIcon path={row.label} />
            ) : (
              <Icon name="folder" size="xs" />
            )}
          </Row.Leading>
          <Row.Label>{row.label}</Row.Label>
        </Row>
      ))}
    </div>
  );
}

function SuggestionPreview({
  suggestion,
}: {
  readonly suggestion: Exclude<ComposerSuggestion, ArgumentSuggestion>;
}): ReactElement {
  if (suggestion.kind === "file") return <MentionPathPreview file={suggestion.file} />;

  if (suggestion.kind === "mention") {
    return (
      <div {...props(text.base, composerStyles.suggestionPreviewTitle)}>{suggestion.label}</div>
    );
  }
  const skill = suggestion.kind === "skill" ? suggestion.skill : undefined;
  const owner = suggestion.kind === "plugin-command" ? suggestion.command.source : "";

  return (
    <>
      <div {...props(text.base, composerStyles.suggestionPreviewTitle)}>
        {skill === undefined
          ? suggestion.label
          : suggestion.label
              .split(/[-_]/u)
              .filter((part) => part !== "")
              .map((part) => `${part.slice(0, 1).toLocaleUpperCase()}${part.slice(1)}`)
              .join(" ")}
      </div>
      <div {...props(text.sm, composerStyles.suggestionPreviewAttribution)}>
        <span aria-hidden="true" {...props(composerStyles.suggestionPreviewIcon)}>
          <Icon name={suggestion.icon} size="xs" />
        </span>
        {skill?.path ?? `Created by ${NYTE_COMMAND_OWNERS.has(owner) ? "Nyte" : owner}`}
      </div>
      <div {...props(text.base, composerStyles.suggestionPreviewDescription)}>
        {suggestion.description}
      </div>
    </>
  );
}

interface ComposerSuggestionsOptions {
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly side: "top" | "bottom";
  readonly suggestionCatalog: ComposerSuggestionCatalog;
  readonly mentionFiles: ComposerMentionFiles;
  readonly hasConversationContext: boolean;
  readonly references: readonly MessageReference[];
  readonly onCommand?: () => void;
  readonly root: string | undefined;
}

interface ComposerSuggestions {
  readonly open: boolean;
  readonly combobox: ComposerComboboxState;
  readonly files: readonly MentionFile[];
  readonly onCompletionChange: (
    completion: ComposerCompletion | undefined,
    document: ComposerDocumentState,
  ) => void;
  readonly onKeyDown: (event: KeyboardEvent) => boolean;
  readonly insertTrigger: (trigger: "@" | "/") => void;
  readonly menu: ReactElement;
}

interface LiveMenu {
  readonly token: SuggestionToken;
  readonly text: string;
  readonly fresh: boolean;
  readonly rows: () => readonly ComposerSuggestion[];
}

export function useComposerSuggestions({
  editorRef,
  anchorRef,
  side,
  suggestionCatalog,
  mentionFiles,
  hasConversationContext,
  references,
  onCommand,
  root,
}: ComposerSuggestionsOptions): ComposerSuggestions {
  const listRef = useRef<HTMLDivElement>(null);
  const [activeOption, setActiveOption] = useState<HTMLDivElement | null>(null);
  const [{ token: menu, active }, dispatch] = useReducer(nextMenu, CLOSED_MENU);
  const popupId = useId();
  const deferredQuery = useDeferredValue(menu?.query ?? "");

  const workbenchView = useSyncExternalStore(
    workbench.subscribe,
    () => (menu?.kind === "mention" && root !== undefined ? workbench.getView(root) : undefined),
    () => undefined,
  );

  const commands =
    suggestionCatalog.status === "ready" && onCommand !== undefined
      ? suggestionCatalog.data.commands
      : NONE;

  const skills = suggestionCatalog.status === "ready" ? suggestionCatalog.data.skills : NONE;
  const files = mentionFiles.status === "ready" ? mentionFiles.data : NONE;
  const scanning = mentionFiles.status === "loading";
  const recent = useRecentSuggestions();
  const frecency = useSuggestionFrecency();

  const recency = useMemo(
    () => ({
      accepted: recent,
      opened:
        workbenchView === undefined
          ? NONE
          : [
              ...new Set(
                [activeEditorFile(workbenchView), ...workbenchView.tabs].flatMap((tab) =>
                  tab?.kind === "file" ? [tab.path] : [],
                ),
              ),
            ],
    }),
    [recent, workbenchView],
  );

  const known = useMemo(
    () => (scanning && root !== undefined ? knownMentionFiles(root, recency) : files),
    [scanning, root, recency, files],
  );

  const rankMentions = useMemo(() => createMentionSuggestionRanking(known), [known]);

  const sources = useMemo(
    (): SuggestionSources => ({
      commands,
      skills,
      mentions: rankMentions,
      hasConversationContext,
      recency,
      frecency,
    }),
    [commands, skills, rankMentions, hasConversationContext, recency, frecency],
  );

  const kind = menu?.kind;
  const argument = menu?.kind === "argument" ? menu : undefined;

  const options =
    argument === undefined
      ? undefined
      : commands.find((command) => command.name === argument.command)?.options;

  const argumentsFor = (query: string): readonly ArgumentSuggestion[] =>
    (options ?? NONE)
      .filter((option) => option.value.startsWith(query) || option.label.startsWith(query))
      .map((option): ArgumentSuggestion => ({
        kind: "argument",
        id: `argument:${option.value}`,
        label: option.label,
        description: option.description ?? "",
        icon: "command",
        value: option.value,
      }));

  const listed = useMemo(
    () =>
      kind === undefined || kind === "argument"
        ? NONE
        : suggestionsFor(kind, deferredQuery, sources),
    [kind, deferredQuery, sources],
  );

  const suggestions = argument === undefined ? listed : argumentsFor(argument.query);

  const typedInFull = listed.some(
    (suggestion) =>
      suggestion.kind === "plugin-command" &&
      suggestion.command.takes_text !== true &&
      suggestion.label.toLocaleLowerCase() === deferredQuery.trim().toLocaleLowerCase(),
  );

  const open =
    menu !== undefined && !typedInFull && (menu.kind !== "argument" || options !== undefined);

  const activeIndex = Math.max(
    0,
    suggestions.findIndex((suggestion) => suggestion.id === active),
  );

  const activeSuggestion = suggestions[activeIndex];

  // oxlint-disable-next-line nyte-code/no-direct-effect -- scrolls the active suggestion into view before paint
  useLayoutEffect(() => {
    const list = listRef.current;

    if (activeOption === null || list === null) return;
    const { scrollTop, clientHeight } = list;
    const top = activeOption.offsetTop;
    const bottom = top + activeOption.offsetHeight;

    if (top < scrollTop) list.scrollTop = top;
    else if (bottom > scrollTop + clientHeight) list.scrollTop = bottom - clientHeight;
  }, [activeOption]);

  const [clipped, setClipped] = useState(false);

  const watchClipped = (description: HTMLElement | null): (() => void) | undefined => {
    if (description === null) return undefined;
    const measure = (): void =>
      setClipped(
        description.scrollWidth > description.clientWidth ||
          description.textContent.startsWith("…"),
      );
    const resizes = new ResizeObserver(measure);
    const edits = new MutationObserver(measure);
    resizes.observe(description);
    edits.observe(description, { characterData: true, childList: true, subtree: true });

    return () => {
      resizes.disconnect();
      edits.disconnect();
    };
  };

  const close = (): void => dispatch({ kind: "token", token: undefined });

  const readLive = (): LiveMenu | undefined => {
    const document = editorRef.current?.readDocument();

    if (menu === undefined || document === undefined) return undefined;
    const token = liveToken(document, menu, commands);

    if (token === undefined) return undefined;

    return {
      token,
      text: document.text,
      fresh:
        token.kind === "argument" ? token.query === argument?.query : token.query === deferredQuery,
      rows: () =>
        token.kind === "argument"
          ? argumentsFor(token.query)
          : suggestionsFor(token.kind, token.query, sources),
    };
  };

  const select = (suggestion: ComposerSuggestion, { token, text }: LiveMenu): void => {
    const editor = editorRef.current;

    if (suggestion.kind === "argument") {
      editor?.replaceText(token.start, token.end, suggestion.value);
    } else if (suggestion.kind === "plugin-command") {
      const runs =
        suggestion.command.takes_text !== true &&
        onCommand !== undefined &&
        references.length === 0 &&
        `${text.slice(0, token.start)}${text.slice(token.end)}`.trim() === "";

      editor?.replaceText(token.start, token.end, `/${suggestion.command.name} `);

      if (runs) queueMicrotask(onCommand);
    } else {
      const reference = suggestionReference(suggestion);

      if (
        reference.kind !== "file" &&
        references.some((candidate) => sameReference(candidate, reference))
      ) {
        editor?.replaceText(token.start, token.end, "");
      } else {
        editor?.insertReference(reference, token.start, token.end);
      }
    }

    if (suggestion.kind !== "argument") rememberSuggestion(suggestion.id);
    close();
  };

  const offersPick = (live: LiveMenu | undefined): boolean => {
    if (live === undefined) return false;
    const commandUnread =
      live.token.kind === "slash" &&
      live.token.start === 0 &&
      onCommand !== undefined &&
      suggestionCatalog.status === "loading";

    return commandUnread || live.rows().length > 0;
  };

  const pick = (live: LiveMenu): void => {
    const choice = pickFor(live.fresh, suggestions, activeSuggestion?.id, live.rows);

    if (choice.kind === "accept") select(choice.suggestion, live);

    if (choice.kind === "select") dispatch({ kind: "select", id: choice.id });
  };

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (!open) return false;
    const key = menuKey(event, { index: activeIndex, count: suggestions.length });

    if (key.kind === "pass") return false;
    const enter = composerEnterAction(event);
    const sends = enter === "submit" || enter === "submit-alternate";
    const live = sends || key.kind === "pick" ? readLive() : undefined;

    if (sends && !offersPick(live)) {
      close();

      return false;
    }
    event.preventDefault();

    if (key.kind === "close") dispatch({ kind: "dismiss" });

    const moved = key.kind === "move" ? suggestions[key.to] : undefined;

    if (moved !== undefined) dispatch({ kind: "select", id: moved.id });

    if (key.kind === "pick") {
      if (live === undefined) close();
      else pick(live);
    }

    return true;
  };

  const describe = (): { label: string; busy: boolean; status?: string } => {
    const empty = suggestions.length === 0;

    if (argument !== undefined) {
      return {
        label: `/${argument.command} suggestions`,
        busy: false,
        status: empty ? "No matches" : undefined,
      };
    }

    if (kind === "mention") {
      const missing =
        mentionFiles.status === "error" ? "Couldn’t load workspace files" : "No context found";

      return {
        label: "Mention files and context",
        busy: scanning,
        status: scanning ? "Loading files…" : empty ? missing : undefined,
      };
    }
    const subject = onCommand === undefined ? "skills" : "commands and skills";

    const missing = {
      loading: `Loading ${subject}…`,
      error: `Couldn’t load ${subject}`,
      ready: "No matches",
    }[suggestionCatalog.status];

    return {
      label: onCommand === undefined ? "Skills" : "Commands and skills",
      busy: suggestionCatalog.status === "loading",
      status: empty ? missing : undefined,
    };
  };

  const description = describe();

  const previewed =
    activeSuggestion === undefined ||
    activeSuggestion.kind === "argument" ||
    activeOption === null ||
    (activeSuggestion.kind !== "file" && !clipped)
      ? undefined
      : activeSuggestion;

  const menuElement = (
    <>
      <Popover.Root
        open={open}
        modal={false}
        onOpenChange={(open, details) => {
          if (open) return;
          const target = details.event.target;

          if (
            details.reason === "escape-key" ||
            ((details.reason === "outside-press" || details.reason === "focus-out") &&
              target instanceof Node &&
              anchorRef.current?.contains(target) === true)
          ) {
            details.cancel();

            return;
          }

          close();
        }}
      >
        <Popover.Portal>
          <Popover.Positioner
            anchor={anchorRef}
            side={side}
            align="start"
            sideOffset={8}
            collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "none" }}
          >
            <Popover.Popup
              role="presentation"
              initialFocus={false}
              onMouseDown={(event) => event.preventDefault()}
              xstyle={composerStyles.suggestionMenu}
            >
              <div
                ref={listRef}
                id={popupId}
                role="listbox"
                aria-busy={description.busy}
                aria-label={description.label}
                {...props(
                  composerStyles.suggestionList,
                  description.status !== undefined && composerStyles.suggestionListAboveStatus,
                )}
              >
                {suggestions.map((suggestion, optionIndex) => {
                  const previous = suggestions[optionIndex - 1];
                  const selected = activeIndex === optionIndex;

                  return (
                    <Fragment key={suggestion.id}>
                      {previous !== undefined && startsGroup(previous, suggestion) && (
                        <div aria-hidden="true" {...props(composerStyles.suggestionSeparator)} />
                      )}
                      <Row
                        id={`${popupId}-${String(optionIndex)}`}
                        ref={selected ? setActiveOption : undefined}
                        role="option"
                        tabIndex={-1}
                        aria-selected={selected}
                        size="lg"
                        interactive
                        selected={selected}
                        xstyle={[text.base, composerStyles.suggestionItem]}
                        onPointerMove={() => dispatch({ kind: "select", id: suggestion.id })}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => {
                          const live = readLive();

                          if (
                            live !== undefined &&
                            (live.fresh || live.rows().some((row) => row.id === suggestion.id))
                          ) {
                            select(suggestion, live);
                          }
                        }}
                      >
                        <Row.Leading aria-hidden="true" xstyle={composerStyles.suggestionIcon}>
                          {suggestion.kind === "file" && suggestion.file.kind === "file" ? (
                            <FileTypeIcon path={suggestion.file.path} />
                          ) : (
                            <Icon name={suggestion.icon} size="xs" />
                          )}
                        </Row.Leading>
                        <Row.Label xstyle={[truncate, composerStyles.suggestionLabel]}>
                          <HighlightedSuggestionText
                            text={suggestion.label}
                            query={deferredQuery}
                          />
                        </Row.Label>
                        <Row.Description
                          ref={selected ? watchClipped : undefined}
                          xstyle={[text.base, truncate, composerStyles.suggestionDescription]}
                        >
                          {suggestion.kind === "file" ? (
                            suggestion.description
                          ) : (
                            <HighlightedSuggestionText
                              text={descriptionExcerpt(suggestion.description, deferredQuery)}
                              query={deferredQuery}
                            />
                          )}
                        </Row.Description>
                      </Row>
                    </Fragment>
                  );
                })}
              </div>
              {description.status !== undefined && (
                <div role="status" {...props(text.base, composerStyles.suggestionEmpty)}>
                  {description.status}
                </div>
              )}
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <PreviewCard open={active !== undefined && previewed !== undefined}>
        {previewed === undefined ? null : (
          <PreviewCardContent
            anchor={listRef}
            side="right"
            align="start"
            sideOffset={-12}
            alignOffset={-8}
            collisionAvoidance={{ side: "flip", align: "shift", fallbackAxisSide: "end" }}
            aria-label={`Details for ${previewed.label}`}
            xstyle={composerStyles.suggestionPreview}
          >
            <SuggestionPreview suggestion={previewed} />
          </PreviewCardContent>
        )}
      </PreviewCard>
    </>
  );

  return {
    open,
    combobox: {
      expanded: open,
      popupId: open ? popupId : undefined,
      activeOption:
        !open || activeSuggestion === undefined ? undefined : `${popupId}-${String(activeIndex)}`,
    },
    files,
    onCompletionChange: (completion, document) => {
      if (completion?.kind === "@") mentionFiles.load?.();
      else if (completion !== undefined && menu === undefined) suggestionCatalog.load?.();
      dispatch({
        kind: "token",
        token:
          completion === undefined
            ? argumentToken(document, commands)
            : {
                kind: completion.kind === "@" ? "mention" : "slash",
                start: completion.start,
                end: completion.end,
                query: completion.query,
              },
      });
    },
    onKeyDown,
    insertTrigger: (trigger) => {
      const editor = editorRef.current;

      if (editor === null) return;
      const { text, selectionStart, selectionEnd } = editor.readDocument();
      const leadingSpace =
        selectionStart > 0 && !/\s/.test(text[selectionStart - 1] ?? "") ? " " : "";
      editor.replaceText(selectionStart, selectionEnd, `${leadingSpace}${trigger}`);
    },
    menu: menuElement,
  };
}
