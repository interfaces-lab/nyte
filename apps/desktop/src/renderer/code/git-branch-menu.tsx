import type { Connection } from "@nyte-ai/sdk/connect";
import type { WorkspaceBranch, WorkspaceRepository } from "@nyte-ai/sdk/server";
import { actionFailureMessage, refusedMessage } from "@nyte-ai/sdk/view";
import type { GitActionResult } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import { Input } from "@nyte-ai/ui/input";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { runGitAction, showGitResult, useGitWork } from "../shared/git-actions.ts";
import type { GitAction } from "../shared/git-actions.ts";
import { GitResult } from "../shared/git-result.tsx";
import { branchLabel, formatSyncSummary, pushFolder } from "./git.ts";

interface GitBranchMenuProps {
  readonly connection: Connection;
  readonly folder: string;
  readonly repository: WorkspaceRepository;
  readonly side?: "top" | "bottom";
  readonly onBranchChanged?: () => void;
}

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
  const [hasRemote, setHasRemote] = useState(false);
  const [newBranch, setNewBranch] = useState("");
  const [error, setError] = useState<GitActionResult | null>(null);
  const refsAbort = useRef<AbortController | null>(null);
  const shown = useRef(false);
  const { running } = useGitWork(folder);

  const currentBranch = repository.branch;
  const label = branchLabel(repository);
  const ahead = repository.upstream?.ahead ?? 0;
  const behind = repository.upstream?.behind ?? 0;
  const busy = running !== undefined;

  const unpublished =
    hasRemote &&
    repository.upstream === undefined &&
    currentBranch !== undefined &&
    repository.head !== undefined;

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
        setHasRemote(result.remotes.length > 0);
        setLoadingRefs(false);
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        setError({
          tone: "error",
          text: "Couldn’t read the branches.",
          detail: errorMessage(cause),
        });
        setLoadingRefs(false);
      },
    );
  };

  const handleOpenChange = (nextOpen: boolean): void => {
    shown.current = nextOpen;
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

  const run = (
    action: GitAction,
    what: string,
    change: () => Promise<GitActionResult>,
    done?: () => void,
  ): void => {
    setError(null);

    void runGitAction(folder, action, async () => {
      try {
        return await change();
      } catch (cause) {
        return refusedMessage(cause, what) ?? actionFailureMessage(cause);
      }
    }).then((result) => {
      if (result === undefined) return;
      showGitResult(folder, undefined);

      if (result.tone === "success") {
        done?.();
        onBranchChanged?.();
      } else if (shown.current) setError(result);
      else toast.add({ type: "error", title: result.text, description: result.detail });
    });
  };

  const close = (): void => {
    shown.current = false;
    setOpen(false);
  };

  const checkoutBranch = (branch: string): void => {
    if (branch === currentBranch) {
      close();

      return;
    }

    run(
      "checkout",
      `Switching to ${branch}`,
      async () => {
        await connection.call("git.checkout", { folder, branch });

        return { tone: "success", text: "" };
      },
      close,
    );
  };

  const createBranch = (): void => {
    const name = newBranch.trim();

    if (name.length === 0) return;

    run(
      "create",
      `Creating ${name}`,
      async () => {
        await connection.call("git.branch", { folder, name });

        return { tone: "success", text: "" };
      },
      () => {
        setNewBranch("");
        close();
      },
    );
  };

  const pushCurrent = (): void =>
    run("push", "The push", async () => pushFolder(connection, folder));

  const syncSummary = formatSyncSummary(ahead, behind);

  return (
    <Popover.Root open={open} onOpenChange={handleOpenChange}>
      <Popover.Trigger
        render={
          <Button
            size="xs"
            variant="ghost"
            icon="git-branch"
            loading={running === "checkout" || running === "push"}
            title={
              syncSummary.length > 0
                ? `Switch Branch: ${label} (${syncSummary})`
                : `Switch Branch: ${label}`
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
                {(ahead > 0 || unpublished) && (
                  <Button
                    size="sm"
                    variant="outline"
                    icon="arrow-up"
                    loading={running === "push"}
                    disabled={busy && running !== "push"}
                    onClick={pushCurrent}
                  >
                    {ahead > 0 ? `Push ↑${String(ahead)}` : "Push"}
                  </Button>
                )}
              </div>
            </div>

            {error !== null && (
              <div {...props(styles.error)}>
                <GitResult result={error} onDismiss={() => setError(null)} />
              </div>
            )}
            {running === "commit" && (
              <p role="status" {...props(text.sm, styles.waiting)}>
                Branches can be switched once the commit is done.
              </p>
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
                loading={running === "create"}
                disabled={newBranch.trim().length === 0 || (busy && running !== "create")}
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
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s1_5,
    flexShrink: 0,
  },
  waiting: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    color: role.contentSecondary,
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
