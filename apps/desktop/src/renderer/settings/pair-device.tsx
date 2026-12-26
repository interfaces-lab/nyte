import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { create, props } from "@stylexjs/stylex";
import type { Connection } from "@nyte-ai/sdk/connect";
import type { TailscalePairing, TailscaleRequest, TailscaleWindow } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Icon } from "@nyte-ai/ui/icon";
import { intent } from "@nyte-ai/ui/surface-theme";
import { glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { useSnapshotFeed } from "@nyte-ai/sdk/react";
import type { FeedState } from "@nyte-ai/sdk/react";
import { useMutation } from "../lib/use-mutation.ts";
import { CopyButton } from "./remote-share.tsx";
import { errorMessage } from "../../shared/error-message.ts";

const FINDER = 7;

interface Opened {
  readonly link: string;
  readonly qr: readonly string[];
  readonly until: string;
  readonly name: string;
}

type Step =
  | { readonly kind: "opening" }
  | { readonly kind: "failed"; readonly message: string }
  | { readonly kind: "open"; readonly opened: Opened }
  | { readonly kind: "paired"; readonly name: string };

async function* pairingPart<T>(
  connection: Connection,
  pick: (pairing: TailscalePairing) => T,
  signal: AbortSignal,
): AsyncIterable<T> {
  for await (const pairing of connection.watch("server.pairing.watch", {}, { signal })) {
    yield pick(pairing);
  }
}

export function usePairingFeed<T>(
  connection: Connection,
  pick: (pairing: TailscalePairing) => T,
): FeedState<T> {
  return useSnapshotFeed(
    "server.pairing.watch",
    (signal) => pairingPart(connection, pick, signal),
    [connection],
  );
}

export function PairDeviceDialog({
  connection,
  address,
  onClose,
}: {
  readonly connection: Connection;
  readonly address: string | undefined;
  readonly onClose: () => void;
}): ReactElement {
  const pairing = usePairingFeed(connection, (snapshot) => snapshot.window);
  const [step, setStep] = useState<Step>({ kind: "opening" });
  const [lapsed, setLapsed] = useState<string | undefined>(undefined);
  const lapse = useRef<ReturnType<typeof setTimeout>>(undefined);

  const open = (): void => {
    setStep({ kind: "opening" });
    clearTimeout(lapse.current);
    void Promise.all([
      connection.call("server.pairing.open", {}),
      connection.call("server.version", {}),
    ]).then(
      ([opened, version]) => {
        setStep({ kind: "open", opened: { ...opened, name: version.name } });
        lapse.current = setTimeout(
          () => setLapsed(opened.until),
          Date.parse(opened.until) - Date.now(),
        );
      },
      (cause: unknown) =>
        setStep({
          kind: "failed",
          message: errorMessage(cause),
        }),
    );
  };

  useMountEffect(() => {
    open();

    return () => {
      clearTimeout(lapse.current);
      void connection.call("server.pairing.close", {}).catch(() => undefined);
    };
  });

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Dialog.Popup xstyle={styles.popup}>
        <PairDevice
          connection={connection}
          step={step}
          lapsed={lapsed}
          pairing={pairing}
          address={address}
          onPaired={(name) => setStep({ kind: "paired", name })}
          onAgain={open}
        />
      </Dialog.Popup>
    </Dialog.Root>
  );
}

function PairDevice({
  connection,
  step,
  lapsed,
  pairing,
  address,
  onPaired,
  onAgain,
}: {
  readonly connection: Connection;
  readonly step: Step;
  readonly lapsed: string | undefined;
  readonly pairing: FeedState<TailscaleWindow | undefined>;
  readonly address: string | undefined;
  readonly onPaired: (name: string) => void;
  readonly onAgain: () => void;
}): ReactElement {
  const [seen, setSeen] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const answer = useMutation({
    mutationFn: async (input: { readonly request: TailscaleRequest; readonly pair: boolean }) => {
      await connection.call(input.pair ? "server.pairing.confirm" : "server.pairing.reject", {
        device: input.request.device,
      });
      return input;
    },
    onSuccess: (input) => {
      if (input.pair) onPaired(input.request.name);
    },
    onError: (cause, { request, pair }) =>
      setFailure(`Couldn't ${pair ? "pair" : "turn away"} ${request.name}: ${errorMessage(cause)}`),
  });
  const respond = (request: TailscaleRequest, pair: boolean): void => {
    setFailure(undefined);
    answer.mutate({ request, pair });
  };

  if (step.kind === "paired") {
    return (
      <>
        <div {...props(styles.paired)}>
          <span {...props(styles.device)}>
            <Icon name="devices" size="lg" />
            <span {...props(intent.success, styles.badge)}>
              <Icon name="checkmark" size="2xs" />
            </span>
          </span>
          <Dialog.Header>
            <Dialog.Title xstyle={styles.centered}>{step.name}</Dialog.Title>
            <Dialog.Description xstyle={styles.centered}>Paired with this Mac</Dialog.Description>
          </Dialog.Header>
        </div>
        <Dialog.Footer>
          <Button variant="outline" icon="plus" onClick={onAgain}>
            Pair Another
          </Button>
          <Done />
        </Dialog.Footer>
      </>
    );
  }

  const window = pairing.status === "ready" ? pairing.data : undefined;
  const opened = step.kind === "open" ? step.opened : undefined;
  const showing = opened !== undefined && window?.until === opened.until;

  if (showing && seen !== opened.until) setSeen(opened.until);
  const expired =
    opened !== undefined &&
    !showing &&
    !answer.isPending &&
    (seen === opened.until || (window === undefined && lapsed === opened.until));
  const requests = expired ? [] : (window?.requests ?? []);

  return (
    <>
      <Dialog.Header>
        <Dialog.Title xstyle={styles.centered}>Pair a Device</Dialog.Title>
        <Dialog.Description xstyle={styles.centered}>
          {step.kind === "failed"
            ? step.message
            : expired
              ? "This code no longer works. Show a new one to pair a device."
              : requests.length > 0
                ? "Pair it only if the device shows the same code."
                : "Open Nyte on a device in your tailnet and tap Scan QR code."}
        </Dialog.Description>
      </Dialog.Header>
      {requests.length === 0 ? (
        <div {...props(styles.tile, (opened === undefined || expired) && styles.tilePending)}>
          {opened !== undefined && !expired && <QrCode rows={opened.qr} />}
        </div>
      ) : (
        <div {...props(styles.requests)}>
          {requests.map((request) => (
            <div key={request.device} {...props(styles.request)}>
              <span {...props(text.baseCompact, styles.name)}>
                <Icon name="devices" size="md" />
                {request.name}
              </span>
              {request.login !== undefined && (
                <span {...props(text.sm, styles.address)}>{request.login}</span>
              )}
              <span aria-label={`Code ${request.code}`} {...props(styles.code)}>
                {`${request.code.slice(0, 3)} ${request.code.slice(3)}`}
              </span>
              <span {...props(styles.answers)}>
                <Button
                  variant="outline"
                  disabled={answer.isPending}
                  onClick={() => respond(request, false)}
                >
                  Turn Away
                </Button>
                <Button
                  variant="solid"
                  tone="primary"
                  disabled={answer.isPending}
                  onClick={() => respond(request, true)}
                >
                  Pair
                </Button>
              </span>
            </div>
          ))}
        </div>
      )}
      {failure !== undefined && (
        <p role="alert" {...props(text.sm, intent.danger, styles.failure)}>
          {failure}
        </p>
      )}
      <div {...props(styles.identity)}>
        <span {...props(text.baseCompact, styles.name)}>
          <Icon name="laptop" size="md" />
          {opened?.name ?? "This Mac"}
        </span>
        <span {...props(text.sm, address === undefined ? styles.pending : styles.address)}>
          {address === undefined ? "Getting the address…" : new URL(address).host}
        </span>
      </div>
      <Dialog.Footer>
        {expired || step.kind === "failed" ? (
          <Button variant="outline" icon="refresh" onClick={onAgain}>
            Show New Code
          </Button>
        ) : (
          opened !== undefined && <CopyButton label="Link" value={opened.link} text="Copy Link" />
        )}
        <Done />
      </Dialog.Footer>
    </>
  );
}

function Done(): ReactElement {
  return (
    <Dialog.Close
      render={
        <Button variant="solid" tone="primary" xstyle={styles.end}>
          Done
        </Button>
      }
    />
  );
}

function QrCode({ rows }: { readonly rows: readonly string[] }): ReactElement {
  const size = rows.length;
  const lines = Array.from({ length: size }, (_, index) => index);

  const drawn = (x: number, y: number): boolean =>
    x >= 0 &&
    x < size &&
    rows[y]?.[x] === "1" &&
    !((x < FINDER && (y < FINDER || y >= size - FINDER)) || (x >= size - FINDER && y < FINDER));

  const runs = lines
    .flatMap((y) =>
      lines
        .filter((x) => drawn(x, y) && !drawn(x - 1, y))
        .map((x) => {
          const end = lines.find((next) => next >= x && !drawn(next + 1, y)) ?? x;

          return `M${String(x + 0.5)} ${String(y + 0.5)}h${String(end - x)}`;
        }),
    )
    .join("");

  const corners = [
    { x: 0, y: 0 },
    { x: size - FINDER, y: 0 },
    { x: 0, y: size - FINDER },
  ];

  return (
    <svg
      role="img"
      aria-label="Pairing QR code"
      viewBox={`0 0 ${String(size)} ${String(size)}`}
      {...props(styles.qr)}
    >
      <path d={runs} strokeWidth={0.86} strokeLinecap="round" {...props(styles.ink)} />
      {corners.map(({ x, y }) => (
        <g key={`${String(x)}-${String(y)}`}>
          <rect
            x={x + 0.5}
            y={y + 0.5}
            width={FINDER - 1}
            height={FINDER - 1}
            rx={1.9}
            strokeWidth={1}
            {...props(styles.ink)}
          />
          <rect x={x + 2} y={y + 2} width={3} height={3} rx={1} {...props(styles.fill)} />
        </g>
      ))}
    </svg>
  );
}

const styles = create({
  popup: {
    width: "min(300px, calc(100vw - 48px))",
    gap: space.s3,
  },
  centered: { textAlign: "center" },
  tile: {
    colorScheme: "light",
    display: "flex",
    aspectRatio: "1",
    padding: space.s3,
    borderRadius: radius.card,
    color: role.contentPrimary,
    backgroundColor: role.bgElevated,
  },
  tilePending: {
    colorScheme: null,
    color: role.fillSecondary,
    backgroundColor: role.fillTertiary,
  },
  qr: { width: "100%", height: "100%" },
  ink: { fill: "none", stroke: "currentColor" },
  fill: { fill: "currentColor" },
  failure: { margin: 0, color: role.contentSecondary, textAlign: "center", textWrap: "pretty" },
  identity: { display: "flex", flexDirection: "column", alignItems: "center", gap: space.s0_5 },
  name: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  address: { fontFamily: type.fontMono, color: role.contentSecondary, userSelect: "text" },
  pending: { color: role.contentTertiary },
  requests: { display: "flex", flexDirection: "column", gap: space.s2 },
  request: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.s1,
    padding: space.s3,
    borderRadius: radius.card,
    backgroundColor: role.fillTertiary,
  },
  code: {
    fontFamily: type.fontMono,
    fontSize: type.font2xl,
    lineHeight: type.leading2xl,
    fontWeight: type.weightSemibold,
    fontVariantNumeric: "tabular-nums",
    color: role.contentPrimary,
  },
  answers: { display: "flex", gap: space.s2, marginBlockStart: space.s1 },
  paired: {
    display: "flex",
    flexDirection: "column",
    alignItems: "center",
    gap: space.s4,
    paddingBlock: space.s5,
  },
  device: {
    position: "relative",
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: `calc(${space.s6} * 2)`,
    height: `calc(${space.s6} * 2)`,
    borderRadius: radius.card,
    color: role.contentPrimary,
    backgroundColor: role.fillTertiary,
  },
  badge: {
    position: "absolute",
    insetBlockEnd: `calc(${space.s1} * -1)`,
    insetInlineEnd: `calc(${space.s1} * -1)`,
    display: "inline-flex",
    alignItems: "center",
    justifyContent: "center",
    width: glyph.md,
    height: glyph.md,
    borderRadius: radius.pill,
    color: role.contentOnInteractiveStrong,
    backgroundColor: role.bgInteractiveStrong,
  },
  end: { marginInlineStart: "auto" },
});
