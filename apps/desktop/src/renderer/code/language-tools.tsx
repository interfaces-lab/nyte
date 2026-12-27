import type { Connection } from "@nyte-ai/sdk/connect";
import type { LanguageKind, LanguageState, LanguageStatus } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Loader } from "@nyte-ai/ui/loader";
import { Popover } from "@nyte-ai/ui/popover";
import { Row } from "@nyte-ai/ui/row";
import { control, menu, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { toast } from "@nyte-ai/ui/toast";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { errorMessage } from "../../shared/error-message.ts";
import { baseName, LANGUAGE_STATE_LABELS } from "./format.ts";
import { activeWork, nextStatusPoll, workDetail, workLabel } from "./language-status.ts";
import type { StatusPolling } from "./language-status.ts";

const FAILED_MS = 5000;

/**
 * The language server and the helpers of a file, in the status bar: an item that says how they are
 * doing, which opens the list of them with why one isn't running and what to do about it. Nothing
 * is drawn for a file that none serves.
 */
export function LanguageTools({
  connection,
  folder,
  path,
  onOpenFile,
}: {
  readonly connection: Connection;
  readonly folder: string;
  readonly path: string;
  readonly onOpenFile: (path: string) => void;
}): ReactElement | null {
  const [servers, setServers] = useState<readonly LanguageStatus[]>([]);
  const [open, setOpen] = useState(false);
  const asked = useRef<() => void>(() => undefined);

  useMountEffect(() => {
    const controller = new AbortController();
    let timer: number | undefined;
    let polling: StatusPolling = { polls: 0, quiet: 0 };
    let latest = 0;

    const query = (): void => {
      latest += 1;
      const turn = latest;

      void connection.call("language.status", { folder, path }, { signal: controller.signal }).then(
        (answer) => {
          if (controller.signal.aborted || turn !== latest) return;
          setServers(answer.servers);
          const next = nextStatusPoll(answer.servers, polling);

          if (next !== undefined) {
            polling = next.polling;
            timer = window.setTimeout(query, next.delay);
          }
        },
        () => {
          if (!controller.signal.aborted && turn === latest) {
            timer = window.setTimeout(query, FAILED_MS);
          }
        },
      );
    };

    asked.current = () => {
      window.clearTimeout(timer);
      polling = { polls: 0, quiet: 0 };
      query();
    };
    query();

    return () => {
      controller.abort();
      window.clearTimeout(timer);
      asked.current = () => undefined;
    };
  });

  if (servers.length === 0) return null;

  const failed = servers.find((server) => server.state === "failed");
  const starting = servers.find((server) => server.state === "starting");
  const work = activeWork(servers);
  const off = servers.find((server) => server.state === "missing" || server.state === "untrusted");
  const busy =
    starting === undefined
      ? work === undefined
        ? undefined
        : workLabel(work.progress)
      : `Starting ${starting.name}…`;
  const untrusted = servers.find((server) => server.untrusted !== undefined)?.untrusted;
  const broken = failed?.config;
  const running = connection.supports("language.restart")
    ? servers.filter((server) => server.state !== "missing" && server.state !== "untrusted")
    : [];

  const run = (title: string, action: Promise<unknown>): void => {
    void action.then(
      () => asked.current(),
      (cause: unknown) => toast.add({ type: "error", title, description: errorMessage(cause) }),
    );
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger
        render={
          failed !== undefined ? (
            <Button
              size="xs"
              variant="ghost"
              tone="danger"
              icon="triangle-alert"
              title="Language Tools"
            >
              <bdi {...props(styles.notice, truncate)}>{failed.name} failed</bdi>
            </Button>
          ) : busy !== undefined ? (
            <Button size="xs" variant="ghost" title="Language Tools">
              <Loader />
              <bdi {...props(styles.notice, truncate)}>{busy}</bdi>
            </Button>
          ) : off !== undefined ? (
            <Button size="xs" variant="ghost" tone="warning" title="Language Tools">
              <bdi {...props(styles.notice, truncate)}>
                {off.name} {LANGUAGE_STATE_LABELS[off.state].toLowerCase()}
              </bdi>
            </Button>
          ) : (
            <Button
              size="xs"
              variant="ghost"
              iconOnly
              icon="code-brackets"
              aria-label="Language Tools"
              title="Language Tools"
            />
          )
        }
      />
      <Popover.Portal>
        <Popover.Positioner side="top" align="end" sideOffset={2}>
          <Popover.Popup aria-label="Language tools" xstyle={styles.popup}>
            <div {...props(text.sm, styles.panel)}>
              {servers.map((server) => (
                <Tool key={server.name} server={server} />
              ))}
              {(untrusted !== undefined || broken !== undefined || running.length > 0) && (
                <div {...props(styles.actions)}>
                  {untrusted !== undefined && (
                    <Action
                      icon="shield"
                      label="Trust Folder"
                      onRun={() =>
                        run(
                          "Couldn't trust this folder",
                          connection.call("workspace.trust", { folder: untrusted, trusted: true }),
                        )
                      }
                    />
                  )}
                  {broken !== undefined && (
                    <Action
                      icon="file-text"
                      label={`Open ${baseName(broken)}`}
                      onRun={() => {
                        setOpen(false);
                        onOpenFile(broken);
                      }}
                    />
                  )}
                  {running.length > 0 && (
                    <Action
                      icon="refresh"
                      label={
                        running.length > 1 ? "Restart All" : `Restart ${running[0]?.name ?? ""}`
                      }
                      onRun={() =>
                        run(
                          "Couldn't restart the language tools",
                          connection.call("language.restart", { folder, path }),
                        )
                      }
                    />
                  )}
                </div>
              )}
            </div>
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

const STATE_ICONS: Readonly<Record<LanguageState, IconName>> = {
  starting: "refresh",
  ready: "circle-check",
  failed: "circle-x",
  missing: "triangle-alert",
  untrusted: "shield",
};

const KIND_LABELS: Readonly<Record<LanguageKind, string>> = {
  server: "Language server",
  linter: "Linter",
  formatter: "Formatter",
};

function Tool({ server }: { readonly server: LanguageStatus }): ReactElement {
  const { state, progress } = server;
  const troubled = state !== "ready" && state !== "starting";
  const tone =
    state === "failed" ? intent.danger : state === "ready" ? intent.success : intent.warning;
  const detail =
    state !== "ready"
      ? LANGUAGE_STATE_LABELS[state]
      : progress !== undefined && progress.done !== true
        ? workDetail(progress)
        : server.kind === undefined
          ? undefined
          : KIND_LABELS[server.kind];
  const reasons = new Set(
    [troubled ? server.message : undefined, server.declared].filter(
      (reason) => reason !== undefined && reason !== "",
    ),
  );

  return (
    <>
      <Row xstyle={styles.row}>
        <Row.Leading>
          {state === "starting" ? (
            <Loader />
          ) : (
            <span {...props(tone, styles.glyph)}>
              <Icon name={STATE_ICONS[state]} size="sm" />
            </span>
          )}
        </Row.Leading>
        <Row.Label>
          {server.name}
          {detail !== undefined && (
            <span {...props(troubled && tone, styles.detail, troubled && styles.toned)}>
              {detail}
            </span>
          )}
        </Row.Label>
      </Row>
      {[...reasons].map((reason) => (
        <Row key={reason} xstyle={styles.reason}>
          <Row.Leading />
          <p {...props(styles.message)}>{reason}</p>
        </Row>
      ))}
    </>
  );
}

function Action({
  icon,
  label,
  onRun,
}: {
  readonly icon: IconName;
  readonly label: string;
  readonly onRun: () => void;
}): ReactElement {
  return (
    <Row interactive xstyle={styles.row}>
      <Row.Primary onClick={onRun}>
        <Row.Leading>
          <Icon name={icon} size="sm" />
        </Row.Leading>
        <Row.Label>{label}</Row.Label>
      </Row.Primary>
    </Row>
  );
}

const styles = create({
  notice: { maxWidth: 160 },
  popup: {
    display: "flex",
    maxHeight: `min(${menu.maxHeight}, var(--available-height))`,
    padding: 0,
    overflowY: "clip",
  },
  panel: {
    display: "flex",
    flexDirection: "column",
    gap: space.px,
    width: "max-content",
    maxWidth: `min(${menu.modelWidth}, var(--available-width))`,
    minHeight: 0,
    padding: space.s1,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  row: { minHeight: control.heightSm },
  glyph: {
    display: "grid",
    placeItems: "center",
    color: role.contentAccent,
  },
  detail: {
    marginInlineStart: space.s1_5,
    color: role.contentTertiary,
  },
  toned: { color: role.contentAccent },
  reason: {
    alignItems: "flex-start",
    minHeight: 0,
    paddingBlockEnd: space.s1,
  },
  message: {
    flex: 1,
    minWidth: 0,
    margin: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
    overflowWrap: "anywhere",
  },
  actions: {
    display: "flex",
    flexDirection: "column",
    gap: space.px,
    marginBlockStart: space.s1,
  },
});
