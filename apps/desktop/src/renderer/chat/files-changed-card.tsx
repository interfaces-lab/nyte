import type { StoreChangedFile } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { basename } from "@nyte-ai/sdk/view";
import { ChangeStats } from "../shared/change-stats.tsx";
import { filesChangedStyles } from "./files-changed-card.stylex.ts";

const VISIBLE_FILES = 5;

export interface FilesChangedCardProps {
  readonly files: readonly StoreChangedFile[];
  readonly more?: number;
  /** Opens the folder's Changes at a file, or at the top for `null`; absent in a chat with no folder. */
  readonly onOpenChanges?: (path: string | null) => void;
}

function FileRow({
  file,
  onOpen,
}: {
  readonly file: StoreChangedFile;
  readonly onOpen: (() => void) | undefined;
}): ReactElement {
  return (
    <Row
      render={<li />}
      interactive={onOpen !== undefined}
      data-change-stats-control=""
      xstyle={filesChangedStyles.fileRow}
    >
      <Tooltip>
        <TooltipTrigger
          render={
            <Row.Primary
              aria-label={`Open ${file.path} in Changes`}
              disabled={onOpen === undefined}
              onClick={onOpen}
            >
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

export function FilesChangedCard({
  files,
  more = 0,
  onOpenChanges,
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
        {shown.map((file) => (
          <FileRow
            key={file.path}
            file={file}
            onOpen={onOpenChanges && (() => onOpenChanges(file.path))}
          />
        ))}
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
