import type { Connection } from "@nyte-ai/sdk/connect";
import { useConnectionState, useModelsFeed } from "@nyte-ai/sdk/react";
import { toModelCatalog } from "@nyte-ai/sdk/view";
import { Button } from "@nyte-ai/ui/button";
import { Kbd } from "@nyte-ai/ui/kbd";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { space } from "@nyte-ai/ui/styles/schema.stylex";
import { motion, role } from "@nyte-ai/ui/styles/vars.stylex";
import { Text } from "@nyte-ai/ui/text";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, keyframes, props } from "@stylexjs/stylex";
import { useEffectEvent, useState } from "react";
import type { ReactElement } from "react";
import { cardSurface } from "../chrome/pane-chrome.tsx";
import { shellLayoutStyles } from "../chrome/window.stylex.ts";
import { WindowShell } from "../chrome/window-shell.tsx";
import { ProvidersSettings } from "../settings/providers.tsx";
import { useLate } from "../lib/use-late.ts";
import { shell } from "../theme/schema.stylex.ts";
import { LookStep } from "./look-step.tsx";
import { ChatsStep } from "./chats-step.tsx";
import { bringIn, foldersIn, sessionKey, useFound } from "./imports.ts";
import type { Bringing, Picks } from "./imports.ts";
import { Page } from "./page.tsx";
import type { Slot } from "./page.tsx";
import { Waiting } from "./waiting.tsx";

type Step = "providers" | "chats" | "look";

const PROVIDERS_MS = 15_000;

/**
 * First run, in Nyte's own window frame: a provider to connect when none is ready, then the look. Each
 * page is made of the rows Settings uses for the same thing, so what is set here is set there. The
 * server lists no provider until its engine has started, so the pages wait for the first one. When
 * none comes, as on a first run offline, the providers page is left out and never shown empty.
 */
export function Onboarding({
  connection,
  opening,
  onSlot,
  onOpen,
  onSkip,
}: {
  readonly connection: Connection;
  readonly opening: boolean;
  readonly onSlot: (slot: Slot | undefined) => void;
  readonly onOpen: () => void;
  readonly onSkip: () => void;
}): ReactElement {
  const models = useModelsFeed(connection);
  const view = models.status === "ready" ? models.data : undefined;
  const ready = (view?.providers ?? []).some(
    (provider) => provider.configured && provider.models.length > 0,
  );
  const found = useFound(connection);
  const [steps, setSteps] = useState<readonly Step[]>();
  const providersLate = useLate(PROVIDERS_MS);
  const [at, setAt] = useState(0);
  const [slot, setLocalSlot] = useState<Slot>();
  const [picks, setPicks] = useState<Picks>({ range: 30, off: new Set(), left: new Set() });
  const [bringing, setBringing] = useState<Bringing>();
  const [brought, setBrought] = useState<ReadonlySet<string>>(new Set());
  const [missed, setMissed] = useState<string>();
  const away = useConnectionState(connection, (state) => state.kind !== "open");
  const sessions =
    found.kind === "found"
      ? found.sessions.filter((session) => !brought.has(sessionKey(session)))
      : [];
  const continuable = sessions.filter((session) => session.continuable);
  const picked =
    found.kind === "found"
      ? foldersIn(continuable, picks, found.at)
          .filter((folder) => !picks.left.has(folder.path))
          .flatMap((folder) => folder.sessions)
      : [];

  const listed = (view?.providers.length ?? 0) > 0;
  const awaitingProviders = models.status === "ready" && !listed && !providersLate;

  if (
    steps === undefined &&
    models.status !== "loading" &&
    !awaitingProviders &&
    found.kind !== "looking"
  ) {
    setSteps([
      ...(listed && !ready ? (["providers"] as const) : []),
      ...(continuable.length > 0 ? (["chats"] as const) : []),
      "look",
    ]);
  }

  const step = steps?.[at];
  const last = steps !== undefined && at === steps.length - 1;
  const place = (next: Slot | undefined): void => {
    setLocalSlot(next);
    onSlot(next);
  };
  const next = (): void => {
    if (steps === undefined || opening || bringing !== undefined) return;
    if (last) onOpen();
    else if (step === "chats" && picked.length > 0) void bring();
    else setAt(at + 1);
  };
  const bring = async (): Promise<void> => {
    setMissed(undefined);
    const failed = await bringIn(connection, picked, setBringing);

    setBringing(undefined);
    if (failed.length > 0) {
      const left = new Set(failed.map(sessionKey));

      setBrought(
        new Set([...brought, ...picked.map(sessionKey).filter((session) => !left.has(session))]),
      );
      setMissed(
        `${failed.length === 1 ? "1 chat wasn't" : `${String(failed.length)} chats weren't`} brought in. ${failed[0]?.message ?? ""}`,
      );

      return;
    }
    setBrought(new Set());
    setAt(at + 1);
  };
  const engineAway = step === "chats" && picked.length > 0 && view?.connected !== true;
  const onKey = useEffectEvent((event: KeyboardEvent) => {
    if (event.key !== "Enter" || event.defaultPrevented || event.isComposing) return;
    if (event.target instanceof Element && event.target.closest("button, input, [role]")) return;
    if ((step === "providers" && !ready) || engineAway) return;
    event.preventDefault();
    next();
  });

  useMountEffect(() => {
    const listen = (event: KeyboardEvent): void => onKey(event);

    window.addEventListener("keydown", listen);

    return () => window.removeEventListener("keydown", listen);
  });

  return (
    <div
      data-onboarding=""
      {...props(styles.overlay, slot !== undefined && styles.hole(slot), opening && styles.leaving)}
    >
      <WindowShell xstyle={[shellLayoutStyles.shell, styles.frame]}>
        <div aria-hidden {...props(shellLayoutStyles.dragBand)} />
        <main
          {...props(
            shellLayoutStyles.main,
            shellLayoutStyles.mainSidebarHidden,
            cardSurface,
            styles.card,
          )}
        >
          <div aria-hidden {...props(styles.drag)} />
          {steps === undefined && <Waiting connection={connection} />}
          {steps !== undefined && step !== undefined && (
            <>
              <div key={step} {...props(styles.body)}>
                {step === "providers" && (
                  <Page
                    title="Connect a provider"
                    lead="Sign in to a provider or add its API key to start a chat. Claude Code and Codex work too."
                  >
                    <ProvidersSettings
                      suggest
                      connection={connection}
                      catalog={view === undefined ? undefined : toModelCatalog(view)}
                      error={models.status === "error" ? models.message : undefined}
                    />
                  </Page>
                )}
                {step === "chats" && found.kind === "found" && (
                  <ChatsStep sessions={sessions} at={found.at} picks={picks} onChange={setPicks} />
                )}
                {step === "look" && <LookStep onSlot={place} />}
              </div>
              <footer {...props(hairline.blockStart, styles.footer)}>
                <Text size="sm" tone="tertiary" tabular>
                  {bringing !== undefined
                    ? away
                      ? `Waiting for the Nyte server, ${String(bringing.of - bringing.done)} chats left`
                      : `Bringing in ${String(bringing.done)} of ${String(bringing.of)} chats`
                    : step === "chats" && missed !== undefined
                      ? missed
                      : steps.length > 1
                        ? `Step ${String(at + 1)} of ${String(steps.length)}`
                        : ""}
                </Text>
                <span {...props(styles.actions)}>
                  {(step === "providers" || (step === "chats" && picked.length > 0)) && (
                    <Button disabled={bringing !== undefined} onClick={() => setAt(at + 1)}>
                      Skip
                    </Button>
                  )}
                  {step === "look" && steps.length === 1 && <Button onClick={onSkip}>Skip</Button>}
                  {at > 0 && (
                    <Button disabled={bringing !== undefined} onClick={() => setAt(at - 1)}>
                      Back
                    </Button>
                  )}
                  <Button
                    variant="solid"
                    tone="primary"
                    disabled={(step === "providers" && !ready) || engineAway || opening}
                    disabledReason={
                      engineAway
                        ? "Waiting for the agent engine to start"
                        : opening
                          ? undefined
                          : "Connect a provider first"
                    }
                    loading={bringing !== undefined}
                    onClick={next}
                  >
                    {last
                      ? "Open Nyte"
                      : step === "chats" && picked.length > 0
                        ? `Bring In ${String(picked.length)} ${picked.length === 1 ? "Chat" : "Chats"}`
                        : "Continue"}
                    <Kbd keys={["⏎"]} inverted />
                  </Button>
                </span>
              </footer>
            </>
          )}
        </main>
      </WindowShell>
    </div>
  );
}

function holePath(slot: Slot, corner: number): string {
  const { x, y, width, height } = slot;
  const right = x + width;
  const bottom = y + height;
  const r = String(corner);

  return [
    `M0 0H${String(window.innerWidth)}V${String(window.innerHeight)}H0Z`,
    `M${String(x + corner)} ${String(y)}H${String(right - corner)}`,
    `A${r} ${r} 0 0 1 ${String(right)} ${String(y + corner)}V${String(bottom - corner)}`,
    `A${r} ${r} 0 0 1 ${String(right - corner)} ${String(bottom)}H${String(x + corner)}`,
    `A${r} ${r} 0 0 1 ${String(x)} ${String(bottom - corner)}V${String(y + corner)}`,
    `A${r} ${r} 0 0 1 ${String(x + corner)} ${String(y)}Z`,
  ].join(" ");
}

const PREVIEW_CORNER = 12;

const enter = keyframes({ from: { opacity: 0, transform: `translateY(${space.s2})` } });

const styles = create({
  overlay: {
    position: "fixed",
    inset: 0,
    transitionProperty: "opacity",
    transitionDuration: "480ms",
    transitionTimingFunction: motion.easeInOutStrong,
  },
  hole: (slot: Slot) => ({ clipPath: `path(evenodd, "${holePath(slot, PREVIEW_CORNER)}")` }),
  leaving: { opacity: 0 },
  frame: { flexDirection: "column" },
  drag: {
    position: "absolute",
    insetBlockStart: 0,
    insetInline: 0,
    height: shell.headerHeight,
    WebkitAppRegion: "drag",
  },
  card: { overflow: "clip" },
  body: {
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    animationName: { default: enter, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: motion.durationSlow,
    animationTimingFunction: motion.easeOutQuint,
  },
  footer: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexShrink: 0,
    gap: space.s3,
    paddingBlock: space.s2,
    paddingInline: space.s4,
    color: role.contentPrimary,
  },
  actions: { display: "flex", alignItems: "center", gap: space.s1 },
});
