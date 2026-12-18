import { Button } from "@nyte-ai/ui/button";
import { CaretMessage } from "@nyte-ai/ui/editor/popup";
import type { EditorPopupAnchor } from "@nyte-ai/ui/editor/popup";
import { SymbolKindGlyph } from "@nyte-ai/ui/editor/symbol-kind";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Loader } from "@nyte-ai/ui/loader";
import {
  MENU_COLLISION,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
} from "@nyte-ai/ui/menu";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef } from "react";
import type { ReactElement } from "react";
import { baseName } from "./format.ts";
import {
  DocumentationMarkdown,
  HighlightedSnippet,
  HoverPopupCard,
  preventFocusSteal,
} from "./hover-doc.tsx";
import type {
  CodeActionItem,
  CompletionCandidate,
  DefinitionTarget,
  DiagnosticItem,
  LspPosition,
  RankedCompletionCandidate,
} from "./lsp.ts";

export interface CompletionPopupState {
  readonly anchor: DOMRect;
  readonly ranked: readonly RankedCompletionCandidate[];
  readonly selected: number;
  readonly resolvedDetail: CompletionCandidate | undefined;
}

interface LocationPreviewItem {
  readonly target: DefinitionTarget;
  readonly snippet: string;
}

export type IntellisensePopupState =
  | {
      readonly kind: "hover";
      readonly anchor: DOMRect;
      readonly contents: string;
      readonly position: LspPosition;
      readonly pinned: boolean;
      readonly diagnostics: readonly DiagnosticItem[];
      readonly quickFixes: readonly CodeActionItem[];
      readonly loadingQuickFixes: boolean;
      readonly runningActionId: string | null;
    }
  | {
      readonly kind: "locations";
      readonly anchor: DOMRect;
      readonly title: string;
      readonly items: readonly LocationPreviewItem[];
      readonly loadingSnippets: boolean;
    }
  | {
      readonly kind: "actions";
      readonly anchor: DOMRect;
      readonly actions: readonly CodeActionItem[];
      readonly runningId: string | null;
    }
  | {
      readonly kind: "rename";
      readonly anchor: DOMRect;
      readonly position: LspPosition;
      readonly name: string;
      readonly busy: boolean;
    }
  | {
      readonly kind: "message";
      readonly anchor: DOMRect;
      readonly message: string;
      readonly detail?: string;
      readonly busy: boolean;
    };

export interface IntellisensePopupsProps {
  readonly completion: CompletionPopupState | undefined;
  readonly popup: IntellisensePopupState | undefined;
  readonly language?: string;
  readonly folder?: string;
  readonly onPickCompletion: (index: number) => void;
  readonly onCloseCompletion: () => void;
  readonly onPickLocation: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onPickAction: (action: CodeActionItem) => void;
  readonly onPickHoverAction?: (action: CodeActionItem) => void;
  readonly onHoverMoreActions?: () => void;
  readonly onSubmitRename: (name: string) => void;
  readonly onCancelRename: () => void;
  readonly onHoverEnter: () => void;
  readonly onHoverLeave: () => void;
  readonly onClosePopup: () => void;
}

const ACTION_GROUPS: readonly (readonly [label: string, prefix: string, exact?: boolean])[] = [
  ["Quick Fix", "quickfix"],
  ["Extract", "refactor.extract"],
  ["Inline", "refactor.inline"],
  ["Rewrite", "refactor.rewrite"],
  ["Refactor", "refactor", true],
  ["Source", "source"],
];

function actionGroupLabel(kind: string): string {
  for (const [label, prefix, exact] of ACTION_GROUPS) {
    if (kind === prefix || (!exact && kind.startsWith(`${prefix}.`))) return label;
  }
  return "More Actions";
}

function scrollSelectedIntoView(element: HTMLDivElement | null): void {
  element?.scrollIntoView({ block: "nearest" });
}

export function IntellisensePopups(p: IntellisensePopupsProps): ReactElement | null {
  const { completion, popup, language = "", folder } = p;
  let active: ReactElement | null = null;

  if (popup !== undefined) {
    const anchor: EditorPopupAnchor = { getBoundingClientRect: () => popup.anchor };

    switch (popup.kind) {
      case "hover":
        active = (
          <HoverPopupCard
            anchor={anchor}
            contents={popup.contents}
            language={language}
            folder={folder}
            diagnostics={popup.diagnostics}
            quickFixes={popup.quickFixes}
            loadingQuickFixes={popup.loadingQuickFixes}
            runningActionId={popup.runningActionId}
            onPickHoverAction={p.onPickHoverAction}
            onHoverMoreActions={p.onHoverMoreActions}
            onOpenFileLink={p.onPickLocation}
            onHoverEnter={p.onHoverEnter}
            onHoverLeave={p.onHoverLeave}
            onClose={p.onClosePopup}
          />
        );
        break;
      case "locations":
        active = (
          <LocationsPickerMenu
            anchor={anchor}
            title={popup.title}
            items={popup.items}
            loadingSnippets={popup.loadingSnippets}
            onPick={p.onPickLocation}
            onClose={p.onClosePopup}
          />
        );
        break;
      case "actions":
        active = (
          <CodeActionsPopupMenu
            anchor={anchor}
            actions={popup.actions}
            runningId={popup.runningId}
            onPick={p.onPickAction}
            onClose={p.onClosePopup}
          />
        );
        break;
      case "rename":
        active = (
          <RenamePopoverCard
            anchor={anchor}
            name={popup.name}
            busy={popup.busy}
            onSubmit={p.onSubmitRename}
            onCancel={p.onCancelRename}
            onClose={p.onClosePopup}
          />
        );
        break;
      case "message":
        active = (
          <CaretMessage
            anchor={anchor}
            message={popup.message}
            detail={popup.detail}
            busy={popup.busy}
            onClose={p.onClosePopup}
          />
        );
        break;
      default: {
        const exhaustive: never = popup;

        return exhaustive;
      }
    }
  }

  return (
    <>
      {completion !== undefined && (
        <CompletionPopupCard
          completion={completion}
          language={language}
          folder={folder}
          onPick={p.onPickCompletion}
          onOpenFileLink={p.onPickLocation}
          onClose={p.onCloseCompletion}
        />
      )}
      {active}
    </>
  );
}

function CompletionPopupCard({
  completion,
  language,
  folder,
  onPick,
  onOpenFileLink,
  onClose,
}: {
  readonly completion: CompletionPopupState;
  readonly language: string;
  readonly folder: string | undefined;
  readonly onPick: (index: number) => void;
  readonly onOpenFileLink: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onClose: () => void;
}): ReactElement {
  const anchor: EditorPopupAnchor = { getBoundingClientRect: () => completion.anchor };
  const detail = completion.resolvedDetail ?? completion.ranked[completion.selected]?.item;

  const shownDetail =
    detail !== undefined && (detail.detail !== "" || detail.documentation !== "")
      ? detail
      : undefined;

  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner
          anchor={anchor}
          side="bottom"
          align="start"
          sideOffset={2}
          collisionAvoidance={MENU_COLLISION}
        >
          <Popover.Popup
            initialFocus={false}
            aria-label="Completions"
            xstyle={[
              styles.completionPopup,
              shownDetail !== undefined && styles.completionWithDetail,
            ]}
            onMouseDown={preventFocusSteal}
            onContextMenu={preventFocusSteal}
            onAuxClick={preventFocusSteal}
            onPointerDown={(event) => event.stopPropagation()}
            onWheel={(event) => event.stopPropagation()}
          >
            {completion.ranked.length === 0 ? (
              <div role="status" {...props(text.sm, styles.empty)}>
                No suggestions
              </div>
            ) : (
              <div role="listbox" aria-label="Suggestions" {...props(styles.completionList)}>
                {completion.ranked.map((entry, index) => (
                  <CompletionItemRow
                    key={`${entry.item.label}:${entry.item.detail}:${String(index)}`}
                    ranked={entry}
                    selected={index === completion.selected}
                    position={index + 1}
                    count={completion.ranked.length}
                    onPick={() => onPick(index)}
                  />
                ))}
              </div>
            )}
            {shownDetail !== undefined && (
              <div
                data-nyte-scrollport=""
                {...props(styles.completionDetail, hairline.inlineStart)}
              >
                {shownDetail.detail !== "" && (
                  <pre {...props(text.code, styles.detailSignature)}>
                    <HighlightedSnippet code={shownDetail.detail} lang={language} />
                  </pre>
                )}
                {shownDetail.documentation !== "" && (
                  <DocumentationMarkdown
                    markdown={shownDetail.documentation}
                    fallbackLang={language}
                    folder={folder}
                    onOpenFileLink={onOpenFileLink}
                  />
                )}
              </div>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function CompletionItemRow({
  ranked,
  selected,
  position,
  count,
  onPick,
}: {
  readonly ranked: RankedCompletionCandidate;
  readonly selected: boolean;
  readonly position: number;
  readonly count: number;
  readonly onPick: () => void;
}): ReactElement {
  const item = ranked.item;
  const matched = new Set(ranked.matches);

  const segments = item.label
    .split("")
    .reduce<{ text: string; matched: boolean }[]>((parts, character, index) => {
      const previous = parts.at(-1);
      const hit = matched.has(index);

      if (previous !== undefined && previous.matched === hit) previous.text += character;
      else parts.push({ text: character, matched: hit });

      return parts;
    }, []);

  return (
    <Row
      ref={selected ? scrollSelectedIntoView : undefined}
      role="option"
      aria-selected={selected}
      aria-posinset={position}
      aria-setsize={count}
      interactive
      selected={selected}
    >
      <Row.Primary tabIndex={-1} onMouseDown={preventFocusSteal} onClick={onPick}>
        <Row.Leading>
          <SymbolKindGlyph kind={item.kind} />
        </Row.Leading>
        <Row.Label>
          <span {...props(text.code, truncate, item.deprecated && styles.deprecated)}>
            {segments.map((segment, index) => (
              // oxlint-disable-next-line react/no-array-index-key -- the pieces of one label, split by the match, are known by their place
              <span key={index} {...props(segment.matched && styles.match)}>
                {segment.text}
              </span>
            ))}
          </span>
        </Row.Label>
        {item.detail !== "" && (
          <Row.Meta>
            <span {...props(text.xs, truncate, styles.completionMeta)}>{item.detail}</span>
          </Row.Meta>
        )}
      </Row.Primary>
    </Row>
  );
}

function LocationsPickerMenu({
  anchor,
  title,
  items,
  loadingSnippets,
  onPick,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly title: string;
  readonly items: readonly LocationPreviewItem[];
  readonly loadingSnippets: boolean;
  readonly onPick: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onClose: () => void;
}): ReactElement {
  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent anchor={anchor} align="start" sideOffset={4} xstyle={styles.locationsMenu}>
        <MenuGroup>
          <MenuGroupLabel>
            <span {...props(styles.locationsHeader)}>
              <span>{title}</span>
              <span {...props(styles.locationsCount)}>{items.length}</span>
              {loadingSnippets && <Loader />}
            </span>
          </MenuGroupLabel>
          {items.map((entry) => {
            const target = entry.target;
            const label =
              entry.snippet !== ""
                ? entry.snippet
                : `${baseName(target.path)}:${String(target.line)}`;

            return (
              <MenuItem
                key={`${target.path}:${String(target.line)}:${String(target.column)}`}
                layout="plain"
                meta={`${target.path}:${String(target.line)}`}
                onClick={(event) => onPick(target, event.altKey)}
              >
                <span {...props(text.code, truncate, styles.locationSnippet)}>{label}</span>
              </MenuItem>
            );
          })}
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

function CodeActionsPopupMenu({
  anchor,
  actions,
  runningId,
  onPick,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly actions: readonly CodeActionItem[];
  readonly runningId: string | null;
  readonly onPick: (action: CodeActionItem) => void;
  readonly onClose: () => void;
}): ReactElement {
  const byLabel = new Map<string, CodeActionItem[]>();
  for (const action of actions) {
    const label = actionGroupLabel(action.kind);
    const list = byLabel.get(label);
    if (list === undefined) byLabel.set(label, [action]);
    else list.push(action);
  }
  const groups = [...ACTION_GROUPS.map(([label]) => label), "More Actions"].flatMap((label) => {
    const list = byLabel.get(label);
    return list === undefined
      ? []
      : [{ label, actions: list.toSorted((a, b) => Number(b.preferred) - Number(a.preferred)) }];
  });

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent
        anchor={anchor}
        align="start"
        sideOffset={4}
        aria-busy={runningId !== null}
        xstyle={styles.actionsMenu}
      >
        {groups.map((group) => (
          <MenuGroup key={group.label}>
            <MenuGroupLabel>{group.label}</MenuGroupLabel>
            {group.actions.map((action) => (
              <MenuItem
                key={action.id}
                layout="plain"
                closeOnClick={false}
                disabled={
                  action.disabledReason !== null || (runningId !== null && runningId !== action.id)
                }
                meta={actionMetaSlot(action, runningId)}
                onClick={() => onPick(action)}
              >
                {action.title}
              </MenuItem>
            ))}
          </MenuGroup>
        ))}
      </MenuContent>
    </Menu>
  );
}

function actionMetaSlot(
  action: CodeActionItem,
  runningId: string | null,
): ReactElement | string | undefined {
  if (runningId === action.id) {
    return (
      <span {...props(styles.applying)}>
        <Loader />
        Applying…
      </span>
    );
  }

  if (action.disabledReason !== null) return action.disabledReason;

  return action.preferred && runningId === null ? <Icon name="return" size="sm" /> : undefined;
}

function RenamePopoverCard({
  anchor,
  name,
  busy,
  onSubmit,
  onCancel,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly name: string;
  readonly busy: boolean;
  readonly onSubmit: (name: string) => void;
  readonly onCancel: () => void;
  readonly onClose: () => void;
}): ReactElement {
  const fieldRef = useRef<HTMLInputElement>(null);

  const commit = (): void => {
    if (busy) return;
    const value = fieldRef.current?.value.trim() ?? "";
    onSubmit(value);
  };

  return (
    <Popover.Root open modal={false} onOpenChange={(open) => !open && onClose()}>
      <Popover.Portal>
        <Popover.Positioner anchor={anchor} side="bottom" align="start" sideOffset={4}>
          <Popover.Popup
            initialFocus={fieldRef}
            aria-label="Rename symbol"
            xstyle={styles.renamePopup}
          >
            <Input
              ref={fieldRef}
              variant="code"
              aria-label="New symbol name"
              aria-busy={busy}
              readOnly={busy}
              defaultValue={name}
              spellCheck={false}
              autoComplete="off"
              xstyle={styles.renameInput}
              onFocus={(event) => event.currentTarget.select()}
              onKeyDown={(event) => {
                event.stopPropagation();

                if (event.nativeEvent.isComposing) return;

                if (event.key === "Escape") {
                  event.preventDefault();
                  onCancel();
                }

                if (event.key === "Enter") {
                  event.preventDefault();
                  commit();
                }
              }}
            />
            <div {...props(styles.renameActions)}>
              <Button size="sm" variant="solid" disabled={busy} onClick={commit}>
                {busy ? "Renaming…" : "Rename"}
              </Button>
              <Button size="sm" variant="ghost" disabled={busy} onClick={onCancel}>
                Cancel
              </Button>
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const styles = create({
  completionPopup: {
    display: "flex",
    alignItems: "flex-start",
    width: "min(440px, var(--available-width))",
    padding: 0,
    overflow: "hidden",
  },
  completionWithDetail: { width: "min(680px, var(--available-width))" },
  completionList: {
    display: "flex",
    flexDirection: "column",
    flex: "1 1 0",
    minWidth: 0,
    maxHeight: "min(320px, var(--available-height))",
    padding: space.s1,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  completionDetail: {
    display: "flex",
    flexDirection: "column",
    flex: "0 0 260px",
    alignSelf: "stretch",
    gap: space.s1_5,
    maxHeight: "min(320px, var(--available-height))",
    paddingBlock: space.s2,
    paddingInline: space.s3,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  detailSignature: {
    margin: 0,
    color: role.contentPrimary,
    whiteSpace: "pre-wrap",
    overflowWrap: "break-word",
    userSelect: "text",
  },
  completionMeta: { maxWidth: 160, color: role.contentTertiary },
  match: { color: role.contentAccent, fontWeight: type.weightSemibold },
  deprecated: { textDecorationLine: "line-through", color: role.contentTertiary },
  empty: { paddingBlock: space.s2, paddingInline: space.s3, color: role.contentSecondary },
  locationsMenu: { maxWidth: "min(640px, var(--available-width))" },
  locationsHeader: { display: "inline-flex", alignItems: "center", gap: space.s1_5 },
  locationsCount: { color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
  locationSnippet: { display: "block", maxWidth: 360, whiteSpace: "pre" },
  actionsMenu: { maxWidth: "min(480px, var(--available-width))" },
  applying: { display: "inline-flex", alignItems: "center", gap: space.s1_5 },
  renamePopup: { display: "flex", flexDirection: "column", gap: space.s1_5, padding: space.s1_5 },
  renameInput: { width: menu.width, maxWidth: "var(--available-width)" },
  renameActions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
  },
});
