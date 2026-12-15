import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceBranch, WorkspaceRepository } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "./format.ts";
import { branchLabel, createPushId, formatSyncSummary, pushFailure } from "./git.ts";

export interface GitBranchMenuProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly repository: WorkspaceRepository;
  readonly side?: "top" | "bottom";
  readonly onBranchChanged?: () => void;
}

type GitAction = "checkout" | "create" | "push";

function sortBranches(
  branches: readonly WorkspaceBranch[],
  current: string | undefined,
): readonly WorkspaceBranch[] {
  return branches.toSorted((left, right) => {
    if (left.name === current && right.name !== current) return -1;
    if (right.name === current && left.name !== current) return 1;

    return left.name.localeCompare(right.name);
  });
}

export function GitBranchMenu({
  connection,
  folder,
  repository,
  side = "top",
  onBranchChanged,
}: GitBranchMenuProps): ReactElement {
  const [open, setOpen] = useState(false);
  const [branches, setBranches] = useState<readonly WorkspaceBranch[]>([]);
  const [loadingRefs, setLoadingRefs] = useState(false);
  const [activeAction, setActiveAction] = useState<GitAction | null>(null);
  const [newBranch, setNewBranch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const refsAbort = useRef<AbortController | null>(null);

  const currentBranch = repository.branch;
  const label = branchLabel(repository);
  const ahead = repository.upstream?.ahead ?? 0;
  const behind = repository.upstream?.behind ?? 0;
  const busy = activeAction !== null;

  useMountEffect(() => () => {
    refsAbort.current?.abort();
  });

  const loadRefs = (): void => {
    refsAbort.current?.abort();
    const controller = new AbortController();
    refsAbort.current = controller;
    setLoadingRefs(true);
    setError(null);

    void connection.call("git.refs", { folder }, { signal: controller.signal }).then(
      (result) => {
        if (controller.signal.aborted) return;
        setBranches(sortBranches(result.branches, result.branch ?? currentBranch));
        setLoadingRefs(false);
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setError(errorMessage(cause));
        setLoadingRefs(false);
      },
    );
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    setOpen(nextOpen);
    if (nextOpen) {
      loadRefs();
    } else {
      refsAbort.current?.abort();
      refsAbort.current = null;
      setNewBranch("");
      setError(null);
    }
  };

  const checkoutBranch = (branch: string): void => {
    if (busy) return;
    if (branch === currentBranch) {
      setOpen(false);

      return;
    }
    setActiveAction("checkout");
    setError(null);

    void connection.call("git.checkout", { folder, branch }).then(
      () => {
        setActiveAction(null);
        setOpen(false);
        onBranchChanged?.();
      },
      (cause: unknown) => {
        setActiveAction(null);
        setError(errorMessage(cause));
      },
    );
  };

  const createBranch = (): void => {
    const name = newBranch.trim();

    if (name.length === 0 || busy) return;
    setActiveAction("create");
    setError(null);

    void connection.call("git.branch", { folder, name }).then(
      () => {
        setActiveAction(null);
        setNewBranch("");
        setOpen(false);
        onBranchChanged?.();
      },
      (cause: unknown) => {
        setActiveAction(null);
        setError(errorMessage(cause));
      },
    );
  };

  const pushCurrent = (): void => {
    if (busy) return;
    setActiveAction("push");
    setError(null);

    void connection.call("git.push", { folder, id: createPushId() }).then(
      (result) => {
        setActiveAction(null);
        const failure = pushFailure(result);

        if (failure !== null) {
          setError(failure);

          return;
        }
        onBranchChanged?.();
      },
      (cause: unknown) => {
        setActiveAction(null);
        setError(errorMessage(cause));
      },
    );
  };

  const syncSummary = formatSyncSummary(ahead, behind);

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        render={
          <Button
            size="xs"
            variant="ghost"
            icon="git-branch"
            loading={activeAction === "checkout" || activeAction === "push"}
            title={
              syncSummary.length > 0
                ? `${label} (${syncSummary}) — Switch branch`
                : `${label} — Switch branch`
            }
          >
            <bdi {...props(styles.triggerText, truncate)}>{label}</bdi>
            {syncSummary.length > 0 && <span {...props(styles.syncCount)}>{syncSummary}</span>}
          </Button>
        }
      />
      <Popover.Portal>
        <Popover.Positioner side={side} align="start" sideOffset={6}>
          <Popover.Popup aria-label="Git branches" xstyle={styles.popup}>
            <div {...props(styles.header, hairline.blockEnd)}>
              <span {...props(text.sm, styles.title)}>Branches</span>
              <div {...props(styles.headerActions)}>
                {ahead > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon="arrow-up"
                    loading={activeAction === "push"}
                    disabled={busy && activeAction !== "push"}
                    onClick={pushCurrent}
                  >
                    Push ↑{ahead}
                  </Button>
                )}
              </div>
            </div>

            {error !== null && (
              <div role="alert" {...props(text.sm, intent.danger, styles.error)}>
                {error}
              </div>
            )}

            <div {...props(styles.list)}>
              {loadingRefs && branches.length === 0 ? (
                <p {...props(text.sm, styles.empty)}>Loading branches…</p>
              ) : branches.length === 0 ? (
                <p {...props(text.sm, styles.empty)}>No local branches found.</p>
              ) : (
                branches.map((branch) => {
                  const current = branch.name === currentBranch;

                  return (
                    <Row
                      key={branch.name}
                      interactive
                      selected={current}
                      title={
                        branch.upstream !== undefined
                          ? `${branch.name} → ${branch.upstream}`
                          : branch.name
                      }
                    >
                      <Row.Primary
                        aria-current={current ? "true" : undefined}
                        disabled={busy}
                        onClick={() => checkoutBranch(branch.name)}
                      >
                        <Row.Leading>
                          <Icon name={current ? "checkmark" : "git-branch"} size="sm" />
                        </Row.Leading>
                        <Row.Label>{branch.name}</Row.Label>
                        <Row.Meta>
                          <span {...props(styles.commitMeta)}>
                            {branch.upstream ?? branch.commit.slice(0, 7)}
                          </span>
                        </Row.Meta>
                      </Row.Primary>
                    </Row>
                  );
                })
              )}
            </div>

            <form
              {...props(styles.createForm, hairline.blockStart)}
              onSubmit={(event) => {
                event.preventDefault();
                createBranch();
              }}
            >
              <Input
                size="sm"
                type="text"
                aria-label="New branch name"
                placeholder="New branch…"
                autoComplete="off"
                spellCheck={false}
                value={newBranch}
                disabled={busy}
                xstyle={styles.createInput}
                onChange={(event) => setNewBranch(event.currentTarget.value)}
              />
              <Button
                type="submit"
                size="sm"
                variant="solid"
                loading={activeAction === "create"}
                disabled={newBranch.trim().length === 0 || (busy && activeAction !== "create")}
              >
                Create
              </Button>
            </form>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const styles = create({
  triggerText: {
    maxWidth: 160,
  },
  syncCount: {
    color: role.contentTertiary,
    fontVariantNumeric: "tabular-nums",
  },
  popup: {
    display: "flex",
    flexDirection: "column",
    width: `min(${menu.modelWidth}, var(--available-width))`,
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
    padding: 0,
    overflowY: "clip",
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    paddingBlock: space.s1_5,
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s1_5,
    flexShrink: 0,
  },
  title: {
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
  },
  headerActions: {
    display: "flex",
    alignItems: "center",
    gap: space.s1,
    flexShrink: 0,
  },
  error: {
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    color: role.contentAccent,
    textWrap: "pretty",
    flexShrink: 0,
  },
  list: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    maxHeight: 240,
    overflowY: "auto",
    overscrollBehavior: "contain",
    padding: space.s1,
    gap: space.px,
  },
  commitMeta: {
    maxWidth: 120,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: role.contentTertiary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  empty: {
    margin: 0,
    paddingBlock: space.s3,
    paddingInline: space.s2,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
  createForm: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    padding: space.s2,
    flexShrink: 0,
  },
  createInput: {
    flex: 1,
    minWidth: 0,
  },
});
