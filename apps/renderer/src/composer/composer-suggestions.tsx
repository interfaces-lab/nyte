import type { ExtensionsCommandOption } from "@nyte-ai/sdk/server";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Popover } from "@nyte-ai/ui/popover";
import { PreviewCard, PreviewCardContent } from "@nyte-ai/ui/preview-card";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { props } from "@stylexjs/stylex";
import {
  Fragment,
  useDeferredValue,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import type { ReactElement, RefObject } from "react";
import { sameReference } from "../references/message-references.ts";
import type { MentionFile, MessageReference } from "../references/message-references.ts";
import type { ComposerCompletion, ComposerDocumentState } from "./composer-document.ts";
import type { ComposerComboboxState, ComposerEditorHandle } from "./composer-editor.tsx";
import {
  rememberSuggestion,
  useRecentSuggestions,
  useSuggestionFrecency,
} from "./composer-recent.ts";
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
} from "./composer-suggestion-menu.ts";
import type {
  ArgumentSuggestion,
  ComposerSkill,
  ComposerSuggestion,
  SuggestionSources,
  SuggestionToken,
} from "./composer-suggestion-menu.ts";
import {
  createMentionSuggestionRanking,
  knownMentionFiles,
  mentionPreviewRows,
} from "./composer-suggestion-ranking.ts";
import { composerStyles } from "./composer.stylex.ts";
import { commandOptions } from "./plugin-command.ts";
import type { ComposerCommand } from "./plugin-command.ts";

const NONE: readonly never[] = [];

const NYTE_COMMAND_OWNERS = new Set(["", "rename", "web", "builtin"]);

export type CommandCompletionOption = Readonly<ExtensionsCommandOption>;

function argumentSuggestion(option: CommandCompletionOption): ArgumentSuggestion {
  return {
    kind: "argument",
    id: `argument:${option.value}`,
    label: option.label,
    description: option.description ?? "",
    icon: "command",
    value: option.value,
  };
}

export type ComposerSource<T> =
  | { readonly status: "loading" }
  | { readonly status: "error" }
  | { readonly status: "ready"; readonly data: T };

export type ComposerSuggestionCatalog = ComposerSource<{
  readonly commands: readonly ComposerCommand[];
  readonly skills: readonly ComposerSkill[];
}>;

export type ComposerMentionFiles = ComposerSource<readonly MentionFile[]>;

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
  const owner =
    suggestion.kind === "plugin-command"
      ? (suggestion.command.owner ?? suggestion.command.source ?? "")
      : "";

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

export interface ComposerSuggestionsListProps {
  readonly open: boolean;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly side?: "top" | "bottom";
  readonly popupId?: string;
  readonly label: string;
  readonly busy?: boolean;
  readonly status?: string;
  readonly query?: string;
  readonly suggestions: readonly ComposerSuggestion[];
  readonly activeIndex: number;
  readonly showPreview?: boolean;
  readonly onHighlight?: (suggestion: ComposerSuggestion) => void;
  readonly onSelect?: (suggestion: ComposerSuggestion) => void;
  readonly onClose?: () => void;
}

export function ComposerSuggestions({
  open,
  anchorRef,
  side = "top",
  popupId: popupIdProp,
  label,
  busy = false,
  status,
  query = "",
  suggestions,
  activeIndex,
  showPreview = false,
  onHighlight,
  onSelect,
  onClose,
}: ComposerSuggestionsListProps): ReactElement {
  const generatedId = useId();
  const popupId = popupIdProp ?? generatedId;
  const listRef = useRef<HTMLDivElement>(null);
  const [activeOption, setActiveOption] = useState<HTMLDivElement | null>(null);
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

  const previewed =
    activeSuggestion === undefined || activeSuggestion.kind === "argument" || activeOption === null
      ? undefined
      : activeSuggestion;

  return (
    <>
      <Popover.Root
        open={open}
        modal={false}
        onOpenChange={(nextOpen, details) => {
          if (nextOpen) return;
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

          onClose?.();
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
              id={popupId}
              role="listbox"
              initialFocus={false}
              aria-busy={busy}
              aria-label={label}
              onMouseDown={(event) => event.preventDefault()}
              xstyle={composerStyles.suggestionMenu}
            >
              <div ref={listRef} {...props(composerStyles.suggestionList)}>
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
                        onPointerMove={() => onHighlight?.(suggestion)}
                        onPointerDown={(event) => event.preventDefault()}
                        onClick={() => onSelect?.(suggestion)}
                      >
                        <Row.Leading aria-hidden="true" xstyle={composerStyles.suggestionIcon}>
                          {suggestion.kind === "file" && suggestion.file.kind === "file" ? (
                            <FileTypeIcon path={suggestion.file.path} />
                          ) : (
                            <Icon name={suggestion.icon} size="xs" />
                          )}
                        </Row.Leading>
                        <Row.Label xstyle={composerStyles.suggestionLabel}>
                          <HighlightedSuggestionText text={suggestion.label} query={query} />
                        </Row.Label>
                        <Row.Description xstyle={[text.base, composerStyles.suggestionDescription]}>
                          {suggestion.kind === "file" ? (
                            suggestion.description
                          ) : (
                            <HighlightedSuggestionText
                              text={descriptionExcerpt(suggestion.description, query)}
                              query={query}
                            />
                          )}
                        </Row.Description>
                      </Row>
                    </Fragment>
                  );
                })}
                {status !== undefined && (
                  <div role="status" {...props(text.base, composerStyles.suggestionEmpty)}>
                    {status}
                  </div>
                )}
              </div>
            </Popover.Popup>
          </Popover.Positioner>
        </Popover.Portal>
      </Popover.Root>
      <PreviewCard open={showPreview && previewed !== undefined}>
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
}

interface ComposerSuggestionsOptions {
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
  readonly anchorRef: RefObject<HTMLElement | null>;
  readonly side: "top" | "bottom";
  readonly root?: string;
  readonly openedFiles?: readonly string[];
  readonly suggestionCatalog: ComposerSuggestionCatalog;
  readonly mentionFiles: ComposerMentionFiles;
  readonly hasConversationContext: boolean;
  readonly references: readonly MessageReference[];
  readonly onCommand?: () => void;
  readonly completeCommand?: (
    name: string,
    prefix: string,
  ) => Promise<readonly CommandCompletionOption[]>;
}

export interface ComposerSuggestionsController {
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

interface ArgumentCompletionState {
  readonly command: string | undefined;
  readonly query: string;
  readonly answered: boolean;
  readonly options: readonly ArgumentSuggestion[];
  readonly error: string | undefined;
}

const EMPTY_ARGUMENTS: ArgumentCompletionState = {
  command: undefined,
  query: "",
  answered: false,
  options: NONE,
  error: undefined,
};

export function useComposerSuggestions({
  editorRef,
  anchorRef,
  side,
  root,
  openedFiles = NONE,
  suggestionCatalog,
  mentionFiles,
  hasConversationContext,
  references,
  onCommand,
  completeCommand,
}: ComposerSuggestionsOptions): ComposerSuggestionsController {
  const [{ token: menu, active }, dispatch] = useReducer(nextMenu, CLOSED_MENU);
  const [argumentState, setArgumentState] = useState<ArgumentCompletionState>(EMPTY_ARGUMENTS);
  const popupId = useId();
  const deferredQuery = useDeferredValue(menu?.query ?? "");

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
      opened: openedFiles,
    }),
    [recent, openedFiles],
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

  // oxlint-disable-next-line nyte-code/no-direct-effect -- debounced async command argument completion
  useEffect(() => {
    if (argument === undefined || completeCommand === undefined) return undefined;

    let cancelled = false;

    const timer = setTimeout(() => {
      void completeCommand(argument.command, argument.query).then(
        (answer) => {
          if (cancelled) return;
          setArgumentState({
            command: argument.command,
            query: argument.query,
            answered: true,
            options: answer.map(argumentSuggestion),
            error: undefined,
          });
        },
        (cause: unknown) => {
          if (cancelled) return;
          setArgumentState({
            command: argument.command,
            query: argument.query,
            answered: true,
            options: NONE,
            error: cause instanceof Error ? cause.message : String(cause),
          });
        },
      );
    }, 120);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [argument, completeCommand]);

  const localOptions =
    argument !== undefined && completeCommand === undefined
      ? commandOptions(commands, argument.command, argument.query)
      : undefined;

  const answered =
    localOptions !== undefined ||
    (argument !== undefined &&
      argumentState.answered &&
      argumentState.command === argument.command &&
      argumentState.query === argument.query);

  const argumentOptions =
    argument !== undefined && argumentState.command === argument.command
      ? argumentState.options
      : NONE;

  const listed = useMemo(
    () =>
      kind === undefined || kind === "argument"
        ? NONE
        : suggestionsFor(kind, deferredQuery, sources),
    [kind, deferredQuery, sources],
  );

  const suggestions =
    argument === undefined ? listed : (localOptions?.map(argumentSuggestion) ?? argumentOptions);

  const typedInFull = listed.some(
    (suggestion) =>
      suggestion.kind === "plugin-command" &&
      suggestion.command.takesText !== true &&
      suggestion.label.toLocaleLowerCase() === deferredQuery.trim().toLocaleLowerCase(),
  );

  const open =
    menu !== undefined &&
    !typedInFull &&
    (menu.kind !== "argument" || completeCommand !== undefined || suggestions.length > 0);

  const activeIndex = Math.max(
    0,
    suggestions.findIndex((suggestion) => suggestion.id === active),
  );

  const activeSuggestion = suggestions[activeIndex];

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
        token.kind === "argument"
          ? answered && token.query === argument?.query
          : token.query === deferredQuery,
      rows: () =>
        token.kind === "argument" ? NONE : suggestionsFor(token.kind, token.query, sources),
    };
  };

  const select = (suggestion: ComposerSuggestion, { token, text }: LiveMenu): void => {
    const editor = editorRef.current;

    if (suggestion.kind === "argument") {
      editor?.replaceText(token.start, token.end, suggestion.value);
    } else if (suggestion.kind === "plugin-command") {
      const runs =
        suggestion.command.takesText !== true &&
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
    if (suggestion.kind !== "plugin-command" || suggestion.command.completes !== true) close();
  };

  const pick = (): void => {
    const live = readLive();

    if (live === undefined) {
      close();

      return;
    }
    const choice = pickFor(live.fresh, suggestions, activeSuggestion?.id, live.rows);

    if (choice.kind === "accept") select(choice.suggestion, live);

    if (choice.kind === "select") dispatch({ kind: "select", id: choice.id });
  };

  const onKeyDown = (event: KeyboardEvent): boolean => {
    if (!open) return false;
    const key = menuKey(event, { index: activeIndex, count: suggestions.length });

    if (key.kind === "pass") return false;
    event.preventDefault();

    if (key.kind === "close") dispatch({ kind: "dismiss" });

    const moved = key.kind === "move" ? suggestions[key.to] : undefined;

    if (moved !== undefined) dispatch({ kind: "select", id: moved.id });

    if (key.kind === "pick") pick();

    return true;
  };

  const describe = (): { label: string; busy: boolean; status?: string } => {
    const empty = suggestions.length === 0;

    if (argument !== undefined) {
      const waiting = answered ? "No matches" : "Loading…";

      return {
        label: `/${argument.command} suggestions`,
        busy: !answered,
        status:
          (argumentState.command === argument.command ? argumentState.error : undefined) ??
          (empty ? waiting : undefined),
      };
    }

    if (kind === "mention") {
      const missing =
        mentionFiles.status === "error" ? "Couldn’t load workspace files" : "No Context Found";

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

  const menuElement = (
    <ComposerSuggestions
      open={open}
      anchorRef={anchorRef}
      side={side}
      popupId={popupId}
      label={description.label}
      busy={description.busy}
      status={description.status}
      query={deferredQuery}
      suggestions={suggestions}
      activeIndex={activeIndex}
      showPreview={active !== undefined}
      onHighlight={(suggestion) => dispatch({ kind: "select", id: suggestion.id })}
      onSelect={(suggestion) => {
        const live = readLive();

        if (
          live !== undefined &&
          (live.fresh || live.rows().some((row) => row.id === suggestion.id))
        ) {
          select(suggestion, live);
        }
      }}
      onClose={close}
    />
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
    onCompletionChange: (completion, document) =>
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
      }),
    onKeyDown,
    insertTrigger: (trigger) => {
      const editor = editorRef.current;

      if (editor === null) return;
      const { text, selectionStart, selectionEnd } = editor.readDocument();
      const leadingSpace =
        selectionStart > 0 && !/\s/u.test(text[selectionStart - 1] ?? "") ? " " : "";
      editor.replaceText(selectionStart, selectionEnd, `${leadingSpace}${trigger}`);
    },
    menu: menuElement,
  };
}
