import type { StoreChangedFile } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { basename } from "@nyte-ai/sdk/view";
import { ChangeStats } from "../shared/change-stats.tsx";
import { DiffView } from "../shared/diff-view.tsx";
import { filesChangedStyles } from "./files-changed-card.stylex.ts";
import { errorMessage } from "../../shared/error-message.ts";

const VISIBLE_FILES = 5;

type FilePatch =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly patch: string }
  | { readonly kind: "failed"; readonly message: string };

export interface FilesChangedCardProps {
  readonly files: readonly StoreChangedFile[];
  readonly more?: number;
  /** Opens the folder's Changes at a file, or at the top for `null`; with it a row opens its file there, as the old card did. */
  readonly onOpenChanges?: (path: string | null) => void;
  /** Reads a file's diff across the chat's runs; without it the rows don't expand. */
  readonly loadPatch?: (path: string) => Promise<string>;
}

function OpenedFileRow({
  file,
  onOpen,
}: {
  readonly file: StoreChangedFile;
  readonly onOpen: () => void;
}): ReactElement {
  return (
    <Row
      render={<li />}
      interactive
      data-change-stats-control=""
      xstyle={filesChangedStyles.fileRow}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Row.Primary aria-label={`Open ${file.path} in Changes`} onClick={onOpen}>
              <Row.Leading xstyle={filesChangedStyles.fileIcon}>
                <FileTypeIcon path={file.path} />
              </Row.Leading>
              <Row.Label xstyle={filesChangedStyles.fileName}>{basename(file.path)}</Row.Label>
              <ChangeStats added={file.added} removed={file.removed} />
            </Row.Primary>
          }
        />
        <TooltipContent side="top">{file.path}</TooltipContent>
      </Tooltip>
    </Row>
  );
}

function ChangedFileRow({
  file,
  loadPatch,
}: {
  readonly file: StoreChangedFile;
  readonly loadPatch: ((path: string) => Promise<string>) | undefined;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const [patch, setPatch] = useState<FilePatch | undefined>();

  const toggle = (next: boolean): void => {
    setOpen(next);
    if (!next || patch !== undefined || loadPatch === undefined) return;
    setPatch({ kind: "loading" });
    loadPatch(file.path).then(
      (text) => setPatch({ kind: "ready", patch: text }),
      (cause: unknown) =>
        setPatch({
          kind: "failed",
          message: errorMessage(cause),
        }),
    );
  };

  return (
    <Collapsible.Root open={open} onOpenChange={toggle} render={<li />}>
      <Row
        interactive={loadPatch !== undefined}
        data-change-stats-control=""
        xstyle={filesChangedStyles.fileRow}
      >
        <Tooltip>
          <TooltipTrigger
            render={
              <Collapsible.Trigger
                variant="plain"
                disabled={loadPatch === undefined}
                render={<Row.Primary aria-label={`Show the diff of ${file.path}`} />}
              >
                <Row.Leading xstyle={filesChangedStyles.fileIcon}>
                  <FileTypeIcon path={file.path} />
                </Row.Leading>
                <Row.Label xstyle={filesChangedStyles.fileName}>{basename(file.path)}</Row.Label>
                <ChangeStats added={file.added} removed={file.removed} />
              </Collapsible.Trigger>
            }
          />
          <TooltipContent side="top">{file.path}</TooltipContent>
        </Tooltip>
      </Row>
      <Collapsible.Panel>
        {patch?.kind === "ready" && patch.patch !== "" && (
          <DiffView diff={{ patch: patch.patch }} variant="inline" />
        )}
        {patch?.kind === "ready" && patch.patch === "" && (
          <p {...props(filesChangedStyles.patchNote)}>No differences.</p>
        )}
        {patch?.kind === "loading" && (
          <p {...props(filesChangedStyles.patchNote)}>Loading the diff…</p>
        )}
        {patch?.kind === "failed" && (
          <p {...props(filesChangedStyles.patchNote)}>Couldn't load the diff: {patch.message}</p>
        )}
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

export function FilesChangedCard({
  files,
  more = 0,
  onOpenChanges,
  loadPatch,
}: FilesChangedCardProps): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const totalCount = files.length + more;
  const title = totalCount === 1 ? "1 File Changed" : `${String(totalCount)} Files Changed`;
  const collapsed = !expanded && files.length > VISIBLE_FILES;
  const shown = collapsed ? files.slice(0, VISIBLE_FILES - 1) : files;

  return (
    <section aria-label={title} {...props(filesChangedStyles.card)}>
      <div {...props(filesChangedStyles.header)}>
        <span {...props(filesChangedStyles.title)}>{title}</span>
        {onOpenChanges !== undefined && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenChanges(null)}
            xstyle={filesChangedStyles.review}
          >
            Review
          </Button>
        )}
      </div>
      <ul {...props(filesChangedStyles.list)}>
        {shown.map((file) =>
          onOpenChanges === undefined ? (
            <ChangedFileRow key={file.path} file={file} loadPatch={loadPatch} />
          ) : (
            <OpenedFileRow key={file.path} file={file} onOpen={() => onOpenChanges(file.path)} />
          ),
        )}
        {collapsed && (
          <Row render={<li />} interactive xstyle={filesChangedStyles.fileRow}>
            <Row.Primary aria-expanded={false} onClick={() => setExpanded(true)}>
              <Row.Leading xstyle={filesChangedStyles.fileIcon}>
                <Icon name="more-horizontal" size="sm" />
              </Row.Leading>
              <Row.Label>{`Show ${String(totalCount - shown.length)} more`}</Row.Label>
            </Row.Primary>
          </Row>
        )}
        {!collapsed && more > 0 && (
          <Row render={<li />} xstyle={filesChangedStyles.fileRow}>
            <Row.Leading xstyle={filesChangedStyles.fileIcon}>
              <Icon name="more-horizontal" size="sm" />
            </Row.Leading>
            <Row.Label>{`+${String(more)} more ${more === 1 ? "file" : "files"}`}</Row.Label>
          </Row>
        )}
      </ul>
    </section>
  );
}
