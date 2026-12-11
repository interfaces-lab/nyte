import type { WorkspaceBranch, WorkspaceRepository } from "@nyte-ai/sdk/server";
import {
  Autocomplete,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteSeparator,
  AutocompleteStatus,
} from "@nyte-ai/ui/autocomplete";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Popover } from "@nyte-ai/ui/popover";
import { menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { truncate } from "@nyte-ai/ui/styles/text.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { useCopyConfirmation } from "../components/copy-confirmation.ts";
import { errorText } from "./composer-draft.ts";
import { ContextHint, ContextTrigger } from "./context-selector.tsx";
import type { ContextSize } from "./context-selector.tsx";
import { contextStyles } from "./context-selector.stylex.ts";

type BranchRow = { readonly kind: "branch"; readonly name: string } | { readonly kind: "create" };

const CREATE: BranchRow = { kind: "create" };

const styles = create({
  popup: {
    display: "flex",
    flexDirection: "column",
    width: `min(${menu.modelWidth}, var(--available-width))`,
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
    padding: menu.padding,
    overflowY: "clip",
  },
  create: { display: "flex", flexDirection: "column", gap: space.s2, padding: space.s1 },
  createLabel: { display: "inline-flex", alignItems: "center", gap: space.s2 },
});

export interface BranchSegmentProps {
  readonly repository: WorkspaceRepository | undefined;
  readonly branches?: readonly WorkspaceBranch[];
  readonly branchesLoading?: boolean;
  readonly branchesError?: string;
  readonly switchable?: boolean;
  readonly size: ContextSize;
  readonly onLoadBranches?: () => Promise<readonly WorkspaceBranch[]>;
  readonly onCheckoutBranch?: (name: string) => void | Promise<unknown>;
  readonly onCreateBranch?: (name: string) => void | Promise<unknown>;
}

export function BranchSegment({
  repository,
  branches,
  branchesLoading,
  branchesError,
  switchable = false,
  size,
  onLoadBranches,
  onCheckoutBranch,
  onCreateBranch,
}: BranchSegmentProps): ReactElement | null {
  if (repository === undefined) return null;

  const label =
    repository.branch ??
    (repository.head === undefined ? undefined : `Detached ${repository.head.slice(0, 7)}`);

  if (label === undefined) return null;

  const canSwitch = switchable && (onCheckoutBranch !== undefined || onCreateBranch !== undefined);

  return canSwitch ? (
    <BranchMenu
      label={label}
      current={repository.branch ?? null}
      branches={branches}
      branchesLoading={branchesLoading}
      branchesError={branchesError}
      size={size}
      onLoadBranches={onLoadBranches}
      onCheckoutBranch={onCheckoutBranch}
      onCreateBranch={onCreateBranch}
    />
  ) : (
    <BranchCopy label={label} size={size} />
  );
}

function BranchCopy({
  label,
  size,
}: {
  readonly label: string;
  readonly size: ContextSize;
}): ReactElement {
  const confirmation = useCopyConfirmation();

  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <ContextTrigger
            size={size}
            icon="git-branch"
            value={label}
            chevron={false}
            onClick={() => confirmation.copy(label)}
          />
        }
      />
      <TooltipContent side="top" xstyle={contextStyles.hint}>
        <ContextHint label={confirmation.copied ? "Copied" : "Copy Branch Name"} value={label} />
      </TooltipContent>
    </Tooltip>
  );
}

function BranchMenu({
  label,
  current,
  branches: branchesProp,
  branchesLoading = false,
  branchesError,
  size,
  onLoadBranches,
  onCheckoutBranch,
  onCreateBranch,
}: {
  readonly label: string;
  readonly current: string | null;
  readonly branches?: readonly WorkspaceBranch[];
  readonly branchesLoading?: boolean;
  readonly branchesError?: string;
  readonly size: ContextSize;
  readonly onLoadBranches?: () => Promise<readonly WorkspaceBranch[]>;
  readonly onCheckoutBranch?: (name: string) => void | Promise<unknown>;
  readonly onCreateBranch?: (name: string) => void | Promise<unknown>;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [naming, setNaming] = useState<string>();
  const [loadedBranches, setLoadedBranches] = useState<readonly WorkspaceBranch[]>();
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string>();
  const [checkingOut, setCheckingOut] = useState(false);
  const [creating, setCreating] = useState(false);
  const requestId = useRef(0);

  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen);

    if (!nextOpen || onLoadBranches === undefined) return;
    const currentRequest = requestId.current + 1;
    requestId.current = currentRequest;
    setLoading(true);
    setLoadError(undefined);
    void onLoadBranches().then(
      (result) => {
        if (requestId.current !== currentRequest) return;
        setLoadedBranches(result);
        setLoading(false);
      },
      (cause: unknown) => {
        if (requestId.current !== currentRequest) return;
        setLoadError(errorText(cause));
        setLoading(false);
      },
    );
  };

  const checkout = (name: string): void => {
    if (onCheckoutBranch === undefined || checkingOut) return;
    setCheckingOut(true);
    void Promise.resolve(onCheckoutBranch(name)).then(
      () => {
        setCheckingOut(false);
      },
      (cause: unknown) => {
        setCheckingOut(false);
        failed(`Couldn’t switch to ${name}`, errorText(cause));
      },
    );
  };

  const createBranch = (name: string): void => {
    if (onCreateBranch === undefined || creating || name === "") return;
    setCreating(true);
    void Promise.resolve(onCreateBranch(name)).then(
      () => {
        setCreating(false);
        setOpen(false);
      },
      (cause: unknown) => {
        setCreating(false);
        failed(`Couldn’t create ${name}`, errorText(cause));
      },
    );
  };

  const query = search.trim().toLowerCase();
  const sourceBranches = loadedBranches ?? branchesProp ?? [];
  const pending = branchesLoading || loading;
  const error = branchesError ?? loadError;

  const branches = sourceBranches
    .filter((candidate) => candidate.name.toLowerCase().includes(query))
    .map((candidate): BranchRow => ({ kind: "branch", name: candidate.name }));

  const items: readonly BranchRow[] =
    onCreateBranch === undefined ? branches : [...branches, CREATE];

  const status = pending
    ? "Loading branches…"
    : error !== undefined
      ? error
      : branches.length === 0
        ? "No branches found"
        : null;

  return (
    <Popover.Root
      open={open}
      onOpenChange={handleOpenChange}
      onOpenChangeComplete={(nextOpen) => {
        if (nextOpen) return;
        setSearch("");
        setNaming(undefined);
      }}
    >
      <Tooltip disabled={open}>
        <TooltipTrigger
          render={
            <Popover.Trigger
              render={
                <ContextTrigger
                  size={size}
                  icon="git-branch"
                  value={label}
                  loading={checkingOut}
                />
              }
            />
          }
        />
        <TooltipContent side="top" xstyle={contextStyles.hint}>
          <ContextHint label="Switch Branch" value={label} />
        </TooltipContent>
      </Tooltip>
      <Popover.Portal>
        <Popover.Positioner side="top" align="start" sideOffset={4}>
          <Popover.Popup aria-label="Branches" xstyle={styles.popup}>
            {naming === undefined ? (
              <Autocomplete
                inline
                open
                autoHighlight
                items={items}
                filter={null}
                value={current === null ? null : { kind: "branch", name: current }}
                inputValue={search}
                itemToStringLabel={(row) => (row.kind === "branch" ? row.name : "Create Branch…")}
                isItemEqualToValue={(row, value) =>
                  row.kind === "branch" && value.kind === "branch" && row.name === value.name
                }
                onInputValueChange={(next, { reason }) => {
                  if (reason !== "item-press") setSearch(next);
                }}
                onValueChange={(row) => {
                  if (row === null) return;

                  if (row.kind === "create") {
                    setNaming(search.trim());

                    return;
                  }

                  setOpen(false);

                  if (row.name !== current) checkout(row.name);
                }}
              >
                <AutocompleteInput
                  variant="inline"
                  aria-label="Search branches"
                  placeholder="Search branches"
                />
                <AutocompleteSeparator />
                <AutocompleteStatus>{status}</AutocompleteStatus>
                <AutocompleteList variant="inline" data-nyte-scrollport>
                  {(row: BranchRow) =>
                    row.kind === "branch" ? (
                      <AutocompleteItem variant="inline" key={row.name} value={row}>
                        {row.name}
                      </AutocompleteItem>
                    ) : (
                      <AutocompleteItem variant="inline" key="create" value={row}>
                        <span {...props(truncate, contextStyles.text, styles.createLabel)}>
                          <Icon name="plus" size="sm" />
                          Create Branch…
                        </span>
                      </AutocompleteItem>
                    )
                  }
                </AutocompleteList>
              </Autocomplete>
            ) : (
              <form
                {...props(styles.create)}
                onSubmit={(event) => {
                  event.preventDefault();
                  createBranch(naming.trim());
                }}
              >
                <Input
                  autoFocus
                  type="text"
                  aria-label="New branch name"
                  placeholder="Branch name"
                  autoComplete="off"
                  spellCheck={false}
                  value={naming}
                  readOnly={creating}
                  onValueChange={setNaming}
                />
                <Button type="submit" variant="solid" loading={creating}>
                  Create Branch
                </Button>
              </form>
            )}
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function failed(title: string, description: string): void {
  toast.add({ type: "error", title, description });
}
