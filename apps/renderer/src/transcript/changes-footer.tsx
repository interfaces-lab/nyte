import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { StoreChangedFile } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { Tooltip, TooltipContent, TooltipTrigger } from "@nyte-ai/ui/tooltip";
import { ChangeStats } from "../components/change-stats.tsx";
import { CHANGES_VISIBLE_FILES, basename, filesChangedLabel } from "./presentation.ts";
import { useTranscriptScope } from "./transcript-context.tsx";
import { turnStyles } from "./turn.stylex.ts";

export interface ChangesCardProps {
  readonly files: readonly StoreChangedFile[];
  readonly more?: number;
  readonly onOpenChanges?: (path: string | null) => void;
}

export function ChangesCard({ files, more = 0, onOpenChanges }: ChangesCardProps): ReactElement {
  const [expanded, setExpanded] = useState(false);
  const totalCount = files.length + more;
  const title = filesChangedLabel(totalCount);
  const collapsed = !expanded && files.length > CHANGES_VISIBLE_FILES;
  const shown = collapsed ? files.slice(0, CHANGES_VISIBLE_FILES - 1) : files;

  return (
    <section aria-label={title} {...props(turnStyles.changesCard)}>
      <div {...props(turnStyles.changesHeader)}>
        <span {...props(turnStyles.changesTitle)}>{title}</span>
        {onOpenChanges !== undefined && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => onOpenChanges(null)}
            xstyle={turnStyles.changesReview}
          >
            Review
          </Button>
        )}
      </div>
      <ul {...props(turnStyles.changesList)}>
        {shown.map((file) => (
          <Row
            key={file.path}
            render={<li />}
            interactive={onOpenChanges !== undefined}
            data-change-stats-control=""
            xstyle={turnStyles.changesFile}
          >
            <Tooltip>
              <TooltipTrigger
                render={
                  <Row.Primary
                    aria-label={`Open ${file.path} in Changes`}
                    onClick={() => onOpenChanges?.(file.path)}
                  >
                    <Row.Leading xstyle={turnStyles.changesFileIcon}>
                      <FileTypeIcon path={file.path} />
                    </Row.Leading>
                    <Row.Label>{basename(file.path)}</Row.Label>
                    <ChangeStats added={file.added} removed={file.removed} />
                  </Row.Primary>
                }
              />
              <TooltipContent side="top">{file.path}</TooltipContent>
            </Tooltip>
          </Row>
        ))}
        {collapsed && (
          <Row render={<li />} interactive xstyle={turnStyles.changesFile}>
            <Row.Primary aria-expanded={false} onClick={() => setExpanded(true)}>
              <Row.Leading xstyle={turnStyles.changesFileIcon}>
                <Icon name="more-horizontal" size="sm" />
              </Row.Leading>
              <Row.Label>{`Show ${String(files.length - shown.length)} more`}</Row.Label>
            </Row.Primary>
          </Row>
        )}
        {!collapsed && more > 0 && (
          <Row render={<li />} xstyle={turnStyles.changesFile}>
            <Row.Leading xstyle={turnStyles.changesFileIcon}>
              <Icon name="more-horizontal" size="sm" />
            </Row.Leading>
            <Row.Label>{`+${String(more)} more ${more === 1 ? "file" : "files"}`}</Row.Label>
          </Row>
        )}
      </ul>
    </section>
  );
}

export type ChangesFooterView =
  | { readonly kind: "reserved" }
  | { readonly kind: "card"; readonly files: readonly StoreChangedFile[]; readonly more?: number };

export function ChangesFooter({ view }: { readonly view: ChangesFooterView }): ReactElement {
  const scope = useTranscriptScope();

  return (
    <div {...props(turnStyles.changesFooter(CHANGES_VISIBLE_FILES))}>
      {view.kind === "card" && (
        <ChangesCard
          files={view.files}
          more={view.more}
          onOpenChanges={scope?.onOpenChanges}
        />
      )}
    </div>
  );
}
