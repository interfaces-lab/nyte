import { router, useLocalSearchParams } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import { displayAddress } from "../computers/connection.ts";
import type { Connection } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { selectionKey } from "../composer/workspace-start.ts";
import { workspaceStorage } from "../composer/workspace-start.tsx";
import { EmptyState } from "../ui/empty-state.tsx";
import { GlassButton } from "../ui/glass-button.tsx";
import { Loader } from "../ui/loader.tsx";
import { glyphs, useTheme } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";

interface LinkTarget {
  readonly path: string;
  readonly params: Readonly<Record<string, string | string[]>>;
  readonly project: string | undefined;
}

let pending: { readonly url: string; readonly target: LinkTarget } | undefined;

/** Opens a `host/<address>/<path>` link: on the active host at once, on another saved host after switching to it. */
export function HostLinkScreen() {
  const theme = useTheme();
  const { connection, hosts, scope, switchTo } = useHost();
  const { host, rest, project, ...query } = useLocalSearchParams();
  const address = single(host);
  const saved = hosts.find((candidate) => displayAddress(candidate) === address);
  const segments = rest === undefined ? [] : [rest].flat();

  const target: LinkTarget = {
    path: `/${segments.map(encodeURIComponent).join("/")}`,
    params: Object.fromEntries(
      Object.entries(query).filter(
        (entry): entry is [string, string | string[]] => entry[1] !== undefined,
      ),
    ),
    project: single(project),
  };

  useMountEffect(() => {
    if (saved === undefined) return;

    if (saved.url === connection.url) {
      openLinkTarget(scope, target, (href) => router.replace(href));

      return;
    }

    pending = { url: saved.url, target };
    void switchTo(saved).catch(() => {
      pending = undefined;
      router.replace("/");
    });
  });

  if (saved === undefined) {
    return (
      <html.div style={styles.screen}>
        <EmptyState
          title="Mac not found"
          description="This link opens a Mac this iPhone isn't connected to. Connect to it, then try again."
          systemImage="desktopcomputer.trianglebadge.exclamationmark"
        >
          <GlassButton label="Back to Inbox" href="/" />
        </EmptyState>
      </html.div>
    );
  }

  return (
    <html.div style={styles.screen}>
      <Loader size={glyphs.row} color={theme.secondaryLabel} />
    </html.div>
  );
}

/** Opens the link that switched hosts, once `connection` is the active host. A link for another host is dropped. */
export function openPendingLink(connection: Connection, scope: string): void {
  const link = pending;
  pending = undefined;

  if (link?.url === connection.url) {
    openLinkTarget(scope, link.target, (href) => router.navigate(href));
  }
}

function openLinkTarget(scope: string, target: LinkTarget, open: (href: Href) => void): void {
  if (target.path === "/new" && target.project !== undefined) {
    workspaceStorage.set(selectionKey(scope), target.project);
  }

  open({ pathname: target.path, params: target.params });
}

function single(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const styles = css.create({
  screen: {
    display: "flex",
    flexDirection: "column",
    justifyContent: "center",
    alignItems: "center",
    height: "100%",
  },
});
