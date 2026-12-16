import type { Connection } from "@nyte-ai/sdk/connect";
import type { ResourcesCatalog } from "@nyte-ai/sdk/server";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { Dialog } from "@nyte-ai/ui/dialog";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { Button } from "@nyte-ai/ui/button";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { errorMessage } from "../../shared/error-message.ts";

const styles = create({
  popup: {
    gap: space.s3,
    width: "min(460px, calc(100vw - 48px))",
  },
  title: { lineHeight: type.leadingBase },
  path: {
    padding: `${space.s1_5} ${space.s2_5}`,
    borderRadius: radius.control,
    backgroundColor: role.bgMutedTranslucent,
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontCode,
    lineHeight: type.leadingCode,
    overflowWrap: "anywhere",
    userSelect: "text",
  },
});

const CONTEXT_FILES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"];

interface TrustPrompt {
  readonly connection: Connection;
  readonly path: string;
}

let prompt: TrustPrompt | undefined;

const offered = new Set<string>();

const listeners = new Set<() => void>();

function subscribe(listener: () => void): () => void {
  listeners.add(listener);

  return () => listeners.delete(listener);
}

function setPrompt(next: TrustPrompt | undefined): void {
  prompt = next;

  for (const listener of listeners) listener();
}

function grant(connection: Connection, folder: string): void {
  void connection.call("workspace.trust", { folder, trusted: true }).catch((cause: unknown) =>
    toast.add({
      type: "error",
      title: "Couldn't trust this folder",
      description: errorMessage(cause),
    }),
  );
}

export function observeTrust(connection: Connection, path: string): void {
  if (offered.has(path)) return;
  offered.add(path);
  setPrompt({ connection, path });
}

/**
 * Offers to trust an untrusted folder that holds anything trust would load: its own skills, or a
 * context file at its top, which the catalog leaves out until the folder is trusted. It asks once
 * per folder and app session, as the old `TrustNotice` did when a chat opened.
 */
export function TrustOffer({
  connection,
  folder,
  catalog,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly catalog: ResourcesCatalog;
}): null {
  useMountEffect(() => {
    if (offered.has(folder)) return undefined;
    let shown = true;
    const top = folder.replace(/\/$/u, "");
    const withheld = catalog.skills.some((skill) => skill.scope === "project")
      ? Promise.resolve(true)
      : Promise.all(
          CONTEXT_FILES.map((name) => connection.call("files.stat", { path: `${top}/${name}` })),
        ).then((found) => found.some((stat) => stat.exists && stat.folder !== true));

    withheld.then(
      (ask) => {
        if (ask && shown) observeTrust(connection, folder);
      },
      () => undefined,
    );

    return () => {
      shown = false;
    };
  });

  return null;
}

export function TrustDialogHost(): ReactElement | null {
  const asked = useSyncExternalStore(subscribe, () => prompt);

  if (asked === undefined) return null;

  const decide = (): void => {
    setPrompt(undefined);
    grant(asked.connection, asked.path);
  };

  return (
    <Dialog.Root
      key={asked.path}
      defaultOpen
      onOpenChange={(open) => !open && setPrompt(undefined)}
    >
      <Dialog.Popup xstyle={styles.popup}>
        <Dialog.Title xstyle={styles.title}>Trust Folder</Dialog.Title>
        <div {...props(styles.path)}>{asked.path}</div>
        <Dialog.Description>
          This folder has its own AGENTS.md or skills. Trusting it gives them to every chat that
          works here.
        </Dialog.Description>
        <Dialog.Footer>
          <Button onClick={() => setPrompt(undefined)}>Not Now</Button>
          <Button variant="solid" tone="primary" onClick={decide}>
            Trust Folder
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
