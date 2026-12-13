import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { ResourcesSkill } from "@nyte-ai/sdk/server";
import { ConfirmDialog, createConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import type { ConfirmHandle } from "@nyte-ai/ui/alert-dialog";
import { Button } from "@nyte-ai/ui/button";
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@nyte-ai/ui/context-menu";
import { Row } from "@nyte-ai/ui/row";
import { toast } from "@nyte-ai/ui/toast";
import { focus, srOnly } from "@nyte-ai/ui/styles/a11y.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useMutation } from "../lib/use-mutation.ts";
import { Empty, Section, revealLabel } from "./parts.tsx";
import { customizeStyles as styles } from "./customize.stylex.ts";
import { PLACE_LABELS, shownPath, skillFolder, skillRoot } from "./skill-places.ts";
import type { SkillAnchors, SkillGroup } from "./skill-places.ts";

/** Shows a file to the user: in the Editor, or in the system's file manager. */
export interface FileOpener {
  readonly open: (path: string, root: string) => void;
  readonly reveal: ((path: string) => void) | undefined;
}

export function fileOpener(openInEditor: (path: string, root: string) => void): FileOpener {
  const bridge = getShellBridge();

  return {
    open: openInEditor,
    reveal: bridge.platform === "web" ? undefined : (path) => void bridge.revealInFolder(path),
  };
}

function SkillRow({
  skill,
  files,
  trashHandle,
}: {
  readonly skill: ResourcesSkill;
  readonly files: FileOpener;
  readonly trashHandle: ConfirmHandle<ResourcesSkill>;
}): ReactElement {
  const bridge = getShellBridge();
  const open = (): void => files.open(skill.path, skillRoot(skill));

  return (
    <ContextMenu>
      <ContextMenuTrigger
        render={<Row variant="bare" role="listitem" xstyle={hairline.blockStartBetween} />}
      >
        <Row.Primary
          title={skill.path}
          xstyle={[styles.row, styles.rowButton, focus.ringInset]}
          onClick={open}
        >
          <span {...props(styles.rowMain)}>
            <span {...props(styles.rowCopy)}>
              <span {...props(text.base, truncate, styles.name)}>{skill.name}</span>
              {skill.description !== "" && (
                <span {...props(text.sm, truncate, styles.detail)}>{skill.description}</span>
              )}
            </span>
            <span aria-hidden="true" {...props(text.sm, styles.meta, styles.reveal)}>
              Open SKILL.md
            </span>
          </span>
        </Row.Primary>
      </ContextMenuTrigger>
      <ContextMenuContent aria-label={`${skill.name} actions`}>
        <ContextMenuItem layout="plain" onClick={open}>
          Open in Editor
        </ContextMenuItem>
        {files.reveal !== undefined && (
          <ContextMenuItem layout="plain" onClick={() => files.reveal?.(skill.path)}>
            {revealLabel(bridge.platform)}
          </ContextMenuItem>
        )}
        <ContextMenuItem layout="plain" onClick={() => void bridge.writeClipboardText(skill.path)}>
          Copy Path
        </ContextMenuItem>
        <ContextMenuSeparator />
        <ContextMenuItem
          layout="plain"
          variant="danger"
          onClick={() => trashHandle.openWithPayload(skill)}
        >
          Move to Trash…
        </ContextMenuItem>
      </ContextMenuContent>
    </ContextMenu>
  );
}

function TrustNotice({
  connection,
  folder,
  count,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly count: number;
}): ReactElement {
  const trust = useMutation({
    mutationFn: async () => {
      await connection.call("workspace.trust", { folder, trusted: true });
    },
    onError: (error) =>
      toast.add({
        type: "error",
        title: "Couldn't trust this folder",
        description: error.message,
      }),
  });

  return (
    <div role="listitem" {...props(styles.notice, hairline.blockStartBetween)}>
      <p {...props(text.base, styles.noticeText)}>
        Chats here don&rsquo;t get {count === 1 ? "this skill" : `these ${String(count)} skills`}{" "}
        until you trust this folder.
      </p>
      <Button
        size="sm"
        variant="solid"
        tone="primary"
        loading={trust.isPending}
        onClick={() => trust.mutate()}
      >
        Trust Folder
      </Button>
    </div>
  );
}

/** Skills grouped by the folder they live in, each heading that folder and one click from the file manager. */
export function SkillsTab({
  connection,
  groups,
  anchors,
  trusted,
  term,
  files,
}: {
  readonly connection: Connection;
  readonly groups: readonly SkillGroup[];
  readonly anchors: SkillAnchors;
  readonly trusted: boolean;
  readonly term: string;
  readonly files: FileOpener;
}): ReactElement {
  const bridge = getShellBridge();
  const [trashHandle] = useState(() => createConfirmHandle<ResourcesSkill>());
  const folderSkills = groups
    .filter((group) => group.place === "folder")
    .reduce((sum, group) => sum + group.skills.length, 0);
  const firstFolderGroup = groups.find((group) => group.place === "folder");

  const trash = useMutation({
    mutationFn: async (skill: ResourcesSkill) => {
      const root = skillRoot(skill);

      await connection.call("files.remove", {
        folder: root,
        paths: [skillFolder(skill).slice(root.length + 1)],
      });
    },
    onSuccess: () => trashHandle.close(),
    onError: (error, skill) =>
      toast.add({
        type: "error",
        title: `Couldn't move ${skill.name} to the Trash`,
        description: error.message,
      }),
  });

  if (groups.length === 0) {
    return term === "" ? (
      <Empty title="No skills here or in your home folder yet.">
        A skill is a folder with a SKILL.md in .nyte/skills, .agents/skills or .gemini/skills.
      </Empty>
    ) : (
      <Empty title={`No skills match \u201C${term}\u201D`} />
    );
  }

  return (
    <>
      {groups.map((group) => (
        <Section
          key={`${group.place}:${group.root}`}
          title={PLACE_LABELS[group.place]}
          path={shownPath(group.root, anchors)}
          actions={
            files.reveal !== undefined && (
              <Button size="sm" onClick={() => files.reveal?.(group.root)}>
                {revealLabel(bridge.platform)}
                <span {...props(srOnly)}>: {shownPath(group.root, anchors)}</span>
              </Button>
            )
          }
        >
          {group === firstFolderGroup && !trusted && anchors.folder !== undefined && (
            <TrustNotice connection={connection} folder={anchors.folder} count={folderSkills} />
          )}
          {group.skills.map((skill) => (
            <SkillRow key={skill.path} skill={skill} files={files} trashHandle={trashHandle} />
          ))}
        </Section>
      ))}
      <ConfirmDialog handle={trashHandle} pending={trash.isPending} onClose={() => trash.reset()}>
        {(skill) => ({
          title: `Move ${skill.name} to the Trash?`,
          description: `Its folder, ${shownPath(skillFolder(skill), anchors)}, goes to the Trash, where you can put it back from.`,
          confirmLabel: "Move to Trash",
          onConfirm: () => trash.mutate(skill),
        })}
      </ConfirmDialog>
    </>
  );
}
