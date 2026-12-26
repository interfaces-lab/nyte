import type { Connection } from "@nyte-ai/sdk/connect";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Icon } from "@nyte-ai/ui/icon";
import { Row } from "@nyte-ai/ui/row";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { getShellBridge } from "../lib/shell-bridge.ts";
import { useRead } from "../workbench/git.ts";
import { shownHost } from "../lib/hosts-bridge.ts";
import { showHostDialog } from "./dialogs.tsx";
import { hostStyles as styles } from "./hosts.stylex.ts";

export function parentFolder(path: string): string {
  const at = path.replace(/\/+$/u, "").lastIndexOf("/");

  return at <= 0 ? "/" : path.slice(0, at);
}

export function childFolder(path: string, name: string): string {
  return path === "/" ? `/${name}` : `${path}/${name}`;
}

async function foldersIn(connection: Connection, folder: string): Promise<readonly string[]> {
  const { files = [], ignored = [] } = await connection.call("files.list", { folder });

  return [...files, ...ignored]
    .filter((name) => name.endsWith("/") && !name.startsWith("."))
    .map((name) => name.slice(0, -1))
    .toSorted((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

/** Picks a folder on the host the window shows, whose disk this machine's own picker can't see. */
export function FolderDialog({
  connection,
  host,
  start,
  onPick,
  onClose,
}: {
  readonly connection: Connection;
  readonly host: string;
  readonly start: string | undefined;
  readonly onPick: (folder: string) => void;
  readonly onClose: () => void;
}): ReactElement {
  const [chosen, setChosen] = useState(start);
  const home = useRead(chosen === undefined ? "home" : undefined, async () => {
    const { home: found } = await connection.call("server.version", {});

    return found ?? "/";
  });
  const folder = chosen ?? home.data;
  const listed = useRead(folder === undefined ? undefined : `folders:${folder}`, () =>
    foldersIn(connection, folder ?? "/"),
  );

  return (
    <Dialog.Root open onOpenChange={(open) => !open && onClose()}>
      <Dialog.Popup aria-busy={listed.isPending}>
        <Dialog.Header>
          <Dialog.Title>Open a Folder on {host}</Dialog.Title>
          <div {...props(text.base, styles.path)}>{folder ?? "…"}</div>
        </Dialog.Header>
        <div {...props(styles.list)}>
          {folder !== undefined && folder !== "/" && (
            <Row>
              <Row.Primary onClick={() => setChosen(parentFolder(folder))}>
                <Row.Leading>
                  <Icon name="arrow-up" size="sm" />
                </Row.Leading>
                <Row.Label>Enclosing Folder</Row.Label>
              </Row.Primary>
            </Row>
          )}
          {folder !== undefined &&
            !listed.isError &&
            listed.data?.map((name) => (
              <Row key={name}>
                <Row.Primary onClick={() => setChosen(childFolder(folder, name))}>
                  <Row.Leading>
                    <Icon name="folder" size="sm" />
                  </Row.Leading>
                  <Row.Label>{name}</Row.Label>
                </Row.Primary>
              </Row>
            ))}
          {listed.isError && (
            <p role="alert" {...props(text.base, styles.error)}>
              Couldn’t list this folder. {errorMessage(listed.error)}
            </p>
          )}
        </div>
        <Dialog.Footer>
          <Dialog.Close render={<Button>Cancel</Button>} />
          <Button
            variant="solid"
            tone="primary"
            disabled={folder === undefined || listed.isError}
            onClick={() => {
              if (folder === undefined) return;
              onPick(folder);
              onClose();
            }}
          >
            Open Folder
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}

/** Asks for a folder on the host the window shows. */
export function pickFolder(connection: Connection, start?: string): Promise<string | null> {
  const host = shownHost();

  if (host === null) return getShellBridge().pickFolder(start);

  return new Promise((resolve) => {
    showHostDialog((close) => (
      <FolderDialog
        connection={connection}
        host={host.name}
        start={start}
        onPick={resolve}
        onClose={() => {
          resolve(null);
          close();
        }}
      />
    ));
  });
}
