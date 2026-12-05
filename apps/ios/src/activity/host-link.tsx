import { router, useLocalSearchParams } from "expo-router";
import type { Href } from "expo-router";
import { css, html } from "react-strict-dom";
import { displayAddress } from "../computers/connection.ts";
import type { SavedHost } from "../computers/connection.ts";
import { useHost } from "../computers/host-context.tsx";
import { switchHost } from "../computers/host-runtime.ts";
import { PROJECT_KEY } from "../composer/projects.ts";
import type { HostStore } from "../store/host-store.ts";
import { Loader } from "../ui/loader.tsx";
import { NotFound } from "../ui/not-found.tsx";
import { firstParam } from "../ui/route-params.ts";
import { iconSizes, useTheme } from "../ui/theme.ts";
import { toast } from "../ui/toast.tsx";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { LEADING_CHAT_PATH, readLeadingChat } from "./activity-sync.ts";
import { DEVICE } from "../ui/device.ts";

const PENDING_LINK_MS = 60_000;

interface LinkTarget {
  readonly path: string;
  readonly params: Readonly<Record<string, string | string[]>>;
  readonly project: string | undefined;
}

let pending:
  | {
      readonly host: SavedHost;
      readonly target: LinkTarget;
      readonly timer: ReturnType<typeof setTimeout>;
    }
  | undefined;

/** Opens a `host/<address>/<path>` link: on the active host at once, on another saved host once it connects. */
export function HostLinkScreen() {
  const theme = useTheme();
  const { host: active, hosts, store } = useHost();
  const { host, rest, project, ...query } = useLocalSearchParams();
  const address = firstParam(host);
  const saved = hosts.find((candidate) => displayAddress(candidate) === address);
  const segments = rest === undefined ? [] : [rest].flat();

  const target: LinkTarget = {
    path: `/${segments.map(encodeURIComponent).join("/")}`,
    params: Object.fromEntries(
      Object.entries(query).filter(
        (entry): entry is [string, string | string[]] => entry[1] !== undefined,
      ),
    ),
    project: firstParam(project),
  };

  useMountEffect(() => {
    if (saved === undefined) return;

    if (saved.id === active.id) {
      openLinkTarget(store, target, (href) => router.replace(href));

      return;
    }

    holdLink(saved, target);
    void switchHost(saved).catch(() => {
      dropPendingLink();
      toast.error(`Couldn\u2019t switch to ${saved.name}`);
      router.replace("/");
    });
  });

  if (saved === undefined) {
    return (
      <NotFound
        title="Mac not found"
        description={`This link opens a Mac this ${DEVICE} isn’t connected to. Connect to it, then try again.`}
      />
    );
  }

  return (
    <html.div style={styles.screen}>
      <Loader size={iconSizes.row} color={theme.secondaryLabel} />
    </html.div>
  );
}

/** Opens the link held for `host`, once `host` is active and connected. */
export function openPendingLink(host: SavedHost, store: HostStore): void {
  const link = pending;

  if (link?.host.id !== host.id) return;
  dropPendingLink();
  openLinkTarget(store, link.target, (href) => router.navigate(href));
}

function holdLink(host: SavedHost, target: LinkTarget): void {
  dropPendingLink();

  const timer = setTimeout(() => {
    if (pending?.host.id !== host.id) return;
    pending = undefined;
    toast.error(`Couldn\u2019t open the link`, `${host.name} didn\u2019t connect.`);
  }, PENDING_LINK_MS);

  pending = { host, target, timer };
}

function dropPendingLink(): void {
  if (pending !== undefined) clearTimeout(pending.timer);
  pending = undefined;
}

function openLinkTarget(store: HostStore, target: LinkTarget, open: (href: Href) => void): void {
  if (target.path === `/${LEADING_CHAT_PATH}`) {
    const chat = readLeadingChat(store.records);
    open(chat === undefined ? "/" : { pathname: "/chat/[id]", params: { id: chat } });

    return;
  }

  if (target.path === "/new" && target.project !== undefined) {
    store.data.set(PROJECT_KEY, target.project);
  }

  open({ pathname: target.path, params: target.params });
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
