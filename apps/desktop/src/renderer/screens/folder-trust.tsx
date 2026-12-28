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
import { listenerSet } from "../lib/listener-set.ts";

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

const TRUSTED_FILES = [
  "AGENTS.override.md",
  "AGENTS.md",
  "AGENTS.MD",
  "CLAUDE.md",
  "CLAUDE.MD",
  ".nyte/SYSTEM.md",
  ".nyte/APPEND_SYSTEM.md",
  ".nyte/code.json",
  ".codex/config.toml",
];

interface TrustPrompt {
  readonly connection: Connection;
  readonly path: string;
}

let prompts: readonly TrustPrompt[] = [];

const offered = new Set<string>();

const listeners = listenerSet();

function setPrompts(next: readonly TrustPrompt[]): void {
  prompts = next;

  listeners.notify();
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

function observeTrust(connection: Connection, path: string): void {
  if (offered.has(path)) return;
  offered.add(path);
  setPrompts([...prompts, { connection, path }]);
}

/** Asks once to trust a folder whose own config is withheld, except the home, which the server won't trust. */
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
    const top = folder.replace(/\/$/u, "");
    if (offered.has(folder) || top === catalog.home) return undefined;
    let shown = true;
    const withheld = catalog.skills.some((skill) => skill.scope === "project")
      ? Promise.resolve(true)
      : Promise.all(
          TRUSTED_FILES.map((name) => connection.call("files.stat", { path: `${top}/${name}` })),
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
  const asked = useSyncExternalStore(listeners.subscribe, () => prompts[0]);

  if (asked === undefined) return null;

  const answered = (): void => setPrompts(prompts.filter((held) => held !== asked));

  const decide = (): void => {
    answered();
    grant(asked.connection, asked.path);
  };

  return (
    <Dialog.Root key={asked.path} defaultOpen onOpenChange={(open) => !open && answered()}>
      <Dialog.Popup xstyle={styles.popup}>
        <Dialog.Title xstyle={styles.title}>Trust Folder</Dialog.Title>
        <div {...props(styles.path)}>{asked.path}</div>
        <Dialog.Description>
          This folder has its own instructions, skills, Codex config, or .nyte/code.json. Trusting
          it gives its instructions to every chat that works here, and lets Nyte run the folder’s
          own language servers and the checkers and test runners it declares. Codex then trusts the
          folder too, loads its config, and starts its MCP servers. Codex and Claude Code read
          AGENTS.md or CLAUDE.md either way.
        </Dialog.Description>
        <Dialog.Footer>
          <Button onClick={answered}>Not Now</Button>
          <Button variant="solid" tone="primary" onClick={decide}>
            Trust Folder
          </Button>
        </Dialog.Footer>
      </Dialog.Popup>
    </Dialog.Root>
  );
}
