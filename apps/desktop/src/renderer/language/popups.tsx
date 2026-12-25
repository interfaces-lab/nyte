import { Button } from "@nyte-ai/ui/button";
import {
  CaretMessage,
  EditorPopup,
  EditorPopupSection,
  EditorPopupSignature,
} from "@nyte-ai/ui/editor/popup";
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
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import {
  DocumentationMarkdown,
  HighlightedSnippet,
  HoverPopupCard,
  preventFocusSteal,
} from "./hover-doc.tsx";
import { PeekCard } from "./peek.tsx";
import type { PeekSource } from "./peek.tsx";
import type { CallHierarchyCall, CallHierarchyNode } from "./lsp-features.ts";
import type { SignatureHelpState } from "./signature-help.ts";
import { shortPath } from "./lsp.ts";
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

/** A rename the code engine planned and left unapplied, since it could not check every use. */
export interface PartialRename {
  readonly newName: string;
  readonly id: string;
  readonly places: number;
  readonly files: number;
  readonly note: string;
}

export interface LocationPreviewItem {
  readonly target: DefinitionTarget;
  readonly snippet: string;
}

export interface LocationsPopup {
  readonly kind: "locations";
  readonly anchor: DOMRect;
  readonly title: string;
  readonly items: readonly LocationPreviewItem[];
  readonly loadingSnippets: boolean;
  /**
   * For a list that rows are added to while it is open: true while more are looked for, and false
   * once they were. A list without it never grows, and need not keep its side.
   */
  readonly findingMore?: boolean;
  readonly note?: string | undefined;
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
  | LocationsPopup
  | {
      readonly kind: "peek";
      readonly anchor: DOMRect;
      readonly name: string;
      readonly sources: readonly [PeekSource, ...PeekSource[]];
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
      readonly partial?: PartialRename;
    }
  | {
      readonly kind: "calls";
      readonly anchor: DOMRect;
      readonly item: CallHierarchyNode;
      readonly direction: "incoming" | "outgoing";
      readonly calls: readonly CallHierarchyCall[];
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
  readonly signature?: SignatureHelpState | undefined;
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
  readonly onCycleSignature?: (step: 1 | -1) => void;
  readonly onCloseSignature?: () => void;
  readonly onSwitchCalls?: (direction: "incoming" | "outgoing") => void;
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
  const { completion, signature, popup, language = "", folder } = p;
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
            findingMore={popup.findingMore}
            note={popup.note}
            onPick={p.onPickLocation}
            onClose={p.onClosePopup}
          />
        );
        break;
      case "peek":
        active = (
          <PeekCard
            anchor={anchor}
            name={popup.name}
            sources={popup.sources}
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
            partial={popup.partial}
            onSubmit={p.onSubmitRename}
            onCancel={p.onCancelRename}
            onClose={p.onClosePopup}
          />
        );
        break;
      case "calls":
        active = (
          <CallHierarchyMenu
            anchor={anchor}
            item={popup.item}
            direction={popup.direction}
            calls={popup.calls}
            onPick={p.onPickLocation}
            onSwitch={(direction) => p.onSwitchCalls?.(direction)}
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
      {signature !== undefined && (
        <SignatureHelpCard
          state={signature}
          language={language}
          folder={folder}
          onCycle={(step) => p.onCycleSignature?.(step)}
          onOpenFileLink={p.onPickLocation}
          onClose={() => p.onCloseSignature?.()}
        />
      )}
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

const LOCATIONS_ROOM = 320;

export function locationKey({ path, line, column }: DefinitionTarget): string {
  return `${path}:${String(line)}:${String(column)}`;
}

function LocationsPickerMenu({
  anchor,
  title,
  items,
  loadingSnippets,
  findingMore,
  note,
  onPick,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly title: string;
  readonly items: readonly LocationPreviewItem[];
  readonly loadingSnippets: boolean;
  readonly findingMore: boolean | undefined;
  readonly note: string | undefined;
  readonly onPick: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [above] = useState(() => {
    const at = anchor.getBoundingClientRect();

    return window.innerHeight - at.bottom < Math.min(at.top, LOCATIONS_ROOM);
  });
  // WARNING: a list that rows are added to must keep its side, and its height above the word, or the rows move under the pointer.
  const held = findingMore !== undefined;

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent
        anchor={anchor}
        align="start"
        sideOffset={4}
        {...(held && {
          side: above ? "top" : "bottom",
          collisionAvoidance: { side: "none", align: "shift" },
        })}
        xstyle={[styles.locationsMenu, held && above && styles.locationsAbove]}
        footer={
          note === undefined ? undefined : (
            <p role="note" {...props(text.sm, styles.checkedNote, styles.locationsNote)}>
              {note}
            </p>
          )
        }
      >
        <MenuGroup>
          <MenuGroupLabel>
            <span {...props(styles.locationsHeader)}>
              <span>{title}</span>
              <span {...props(styles.locationsCount)}>{items.length}</span>
              {loadingSnippets && <Loader />}
              {findingMore === true && (
                <span role="status" {...props(styles.locationsCount)}>
                  Finding more…
                </span>
              )}
            </span>
          </MenuGroupLabel>
          {items.map((entry) => {
            const target = entry.target;
            const where = `${shortPath(target.path)}:${String(target.line)}`;

            return (
              <MenuItem
                key={locationKey(target)}
                layout="plain"
                meta={where}
                onClick={(event) => onPick(target, event.altKey)}
              >
                <span {...props(text.code, truncate, styles.locationSnippet)}>
                  {entry.snippet === "" ? where.slice(where.lastIndexOf("/") + 1) : entry.snippet}
                </span>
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

function SignatureHelpCard({
  state,
  language,
  folder,
  onCycle,
  onOpenFileLink,
  onClose,
}: {
  readonly state: SignatureHelpState;
  readonly language: string;
  readonly folder: string | undefined;
  readonly onCycle: (step: 1 | -1) => void;
  readonly onOpenFileLink: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onClose: () => void;
}): ReactElement | null {
  const signature = state.help.signatures[state.selected];
  if (signature === undefined) return null;
  const count = state.help.signatures.length;
  const parameter =
    signature.activeParameter === undefined
      ? undefined
      : signature.parameters[signature.activeParameter];
  const span = parameter?.span;
  const docs = [parameter?.documentation ?? "", signature.documentation].filter(
    (part) => part !== "",
  );

  return (
    <EditorPopup
      anchor={{ getBoundingClientRect: () => state.anchor }}
      label="Parameter hints"
      side="top"
      onClose={onClose}
    >
      <EditorPopupSignature>
        <div {...props(styles.signatureRow)}>
          {count > 1 && (
            <span {...props(styles.overloads)}>
              <Button
                iconOnly
                size="2xs"
                variant="ghost"
                icon="arrow-up"
                aria-label="Previous Signature"
                onMouseDown={preventFocusSteal}
                onClick={() => onCycle(-1)}
              />
              <span {...props(text.xs, styles.overloadCount)}>
                {`${String(state.selected + 1)}/${String(count)}`}
              </span>
              <Button
                iconOnly
                size="2xs"
                variant="ghost"
                icon="arrow-down"
                aria-label="Next Signature"
                onMouseDown={preventFocusSteal}
                onClick={() => onCycle(1)}
              />
            </span>
          )}
          <code data-nyte-code="" {...props(styles.signatureLabel)}>
            {span === undefined ? (
              signature.label
            ) : (
              <>
                {signature.label.slice(0, span[0])}
                <span {...props(styles.activeParameter)}>
                  {signature.label.slice(span[0], span[1])}
                </span>
                {signature.label.slice(span[1])}
              </>
            )}
          </code>
        </div>
      </EditorPopupSignature>
      {docs.length > 0 && (
        <EditorPopupSection>
          <DocumentationMarkdown
            markdown={docs.join("\n\n")}
            fallbackLang={language}
            folder={folder}
            onOpenFileLink={onOpenFileLink}
          />
        </EditorPopupSection>
      )}
    </EditorPopup>
  );
}

function CallHierarchyMenu({
  anchor,
  item,
  direction,
  calls,
  onPick,
  onSwitch,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly item: CallHierarchyNode;
  readonly direction: "incoming" | "outgoing";
  readonly calls: readonly CallHierarchyCall[];
  readonly onPick: (target: DefinitionTarget, inSplit: boolean) => void;
  readonly onSwitch: (direction: "incoming" | "outgoing") => void;
  readonly onClose: () => void;
}): ReactElement {
  const incoming = direction === "incoming";

  return (
    <Menu open onOpenChange={(open) => !open && onClose()}>
      <MenuContent anchor={anchor} align="start" sideOffset={4} xstyle={styles.locationsMenu}>
        <MenuGroup>
          <MenuGroupLabel>
            <span {...props(styles.locationsHeader)}>
              <span>{`${incoming ? "Calls to" : "Calls from"} ${item.name}`}</span>
              <span {...props(styles.locationsCount)}>{calls.length}</span>
            </span>
          </MenuGroupLabel>
          {calls.length === 0 && (
            <MenuItem layout="plain" disabled>
              {incoming ? "No callers found" : "No calls found"}
            </MenuItem>
          )}
          {calls.map((call) => {
            const at = incoming
              ? (call.ranges[0] ?? call.item.selectionRange)
              : call.item.selectionRange;
            const target: DefinitionTarget = {
              path: call.item.path,
              line: at.start.line + 1,
              column: at.start.character + 1,
            };

            return (
              <MenuItem
                key={`${call.item.path}:${String(at.start.line)}:${String(at.start.character)}:${call.item.name}`}
                layout="plain"
                meta={`${call.item.path}:${String(target.line)}`}
                onClick={(event) => onPick(target, event.altKey)}
              >
                <span {...props(styles.callRow)}>
                  <SymbolKindGlyph kind={call.item.kind} />
                  <span {...props(text.code, truncate)}>{call.item.name}</span>
                </span>
              </MenuItem>
            );
          })}
        </MenuGroup>
        <MenuGroup>
          <MenuItem
            layout="plain"
            closeOnClick={false}
            onClick={() => onSwitch(incoming ? "outgoing" : "incoming")}
          >
            {incoming ? "Show Outgoing Calls" : "Show Incoming Calls"}
          </MenuItem>
        </MenuGroup>
      </MenuContent>
    </Menu>
  );
}

function renameCount(partial: PartialRename): string {
  const places = `${String(partial.places)} ${partial.places === 1 ? "place" : "places"}`;
  const files = `${String(partial.files)} ${partial.files === 1 ? "file" : "files"}`;

  return `Renames ${places} in ${files}.`;
}

function RenamePopoverCard({
  anchor,
  name,
  busy,
  partial,
  onSubmit,
  onCancel,
  onClose,
}: {
  readonly anchor: EditorPopupAnchor;
  readonly name: string;
  readonly busy: boolean;
  readonly partial: PartialRename | undefined;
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
              readOnly={busy || partial !== undefined}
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
            {partial !== undefined && (
              <p role="note" {...props(text.sm, styles.checkedNote, styles.renameNote)}>
                {`${partial.note} ${renameCount(partial)} Uses in what was not checked keep the old name.`}
              </p>
            )}
            <div {...props(styles.renameActions)}>
              <Button size="sm" variant="solid" disabled={busy} onClick={commit}>
                {busy ? "Renaming…" : partial === undefined ? "Rename" : "Rename Anyway"}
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
  locationsAbove: { height: `min(${String(LOCATIONS_ROOM)}px, var(--available-height))` },
  locationsHeader: { display: "inline-flex", alignItems: "center", gap: space.s1_5 },
  locationsCount: { color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
  locationSnippet: { display: "block", maxWidth: 360, whiteSpace: "pre" },
  actionsMenu: { maxWidth: "min(480px, var(--available-width))" },
  applying: { display: "inline-flex", alignItems: "center", gap: space.s1_5 },
  signatureRow: { display: "flex", alignItems: "flex-start", gap: space.s1_5, minWidth: 0 },
  overloads: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s0_5,
    flexShrink: 0,
    fontFamily: type.fontSans,
  },
  overloadCount: { color: role.contentSecondary, fontVariantNumeric: "tabular-nums" },
  signatureLabel: {
    minWidth: 0,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
  activeParameter: {
    color: role.contentAccent,
    fontWeight: type.weightSemibold,
    textDecorationLine: "underline",
    textDecorationThickness: "from-font",
    textUnderlinePosition: "from-font",
  },
  callRow: { display: "inline-flex", alignItems: "center", gap: space.s1_5, minWidth: 0 },
  checkedNote: { margin: 0, color: role.contentSecondary, textWrap: "pretty" },
  locationsNote: { paddingBlock: menu.itemPaddingBlock, paddingInline: menu.itemPaddingInline },
  renamePopup: { display: "flex", flexDirection: "column", gap: space.s1_5, padding: space.s1_5 },
  renameNote: { maxWidth: menu.width, paddingInline: space.s1 },
  renameInput: { width: menu.width, maxWidth: "var(--available-width)" },
  renameActions: {
    display: "flex",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: space.s1,
  },
});
