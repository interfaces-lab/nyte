import { useState } from "react";
import type { ReactElement } from "react";
import { create, props } from "@stylexjs/stylex";
import { toQR } from "toqr";
import { Button } from "@nyte-ai/ui/button";
import { Dialog } from "@nyte-ai/ui/dialog";
import { Icon } from "@nyte-ai/ui/icon";
import { intent } from "@nyte-ai/ui/surface-theme";
import { glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { pairingLink } from "../contract/connection.ts";
import { nyte } from "../contract/nyte.ts";
import { currentConnection } from "../data/connection.ts";
import { useClientRows } from "../data/host.ts";
import { preferences, useSetting } from "../preferences/index.ts";
import { CopyButton } from "./remote-share.tsx";

const FINDER = 7;

const HOLE = 9;

const MOON = "M10 2.5a7.5 7.5 0 1 0 5.6 12.5A6 6 0 0 1 10 2.5z";

const PLACEHOLDER = pairingLink("https://nyte.tailnet.ts.net");

export function PairDeviceDialog({
  open,
  address,
  onOpenChange,
}: {
  readonly open: boolean;
  readonly address: string | undefined;
  readonly onOpenChange: (open: boolean) => void;
}): ReactElement {
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Popup xstyle={styles.popup}>
        <PairDevice address={address} />
      </Dialog.Popup>
    </Dialog.Root>
  );
}

function PairDevice({ address }: { readonly address: string | undefined }): ReactElement {
  const [since, setSince] = useState(Date.now);
  const rows = useClientRows();
  const self = currentConnection()?.principal;
  const label = useSetting(preferences.deviceLabel) ?? nyte.machineName ?? "This Mac";

  const paired = [...(rows?.values() ?? [])]
    .filter((row) => row.principal !== self && row.since >= since)
    .toSorted((a, b) => b.since - a.since)[0];

  if (paired !== undefined) {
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
            <Dialog.Title xstyle={styles.centered}>{paired.name}</Dialog.Title>
            <Dialog.Description xstyle={styles.centered}>Paired with this Mac</Dialog.Description>
          </Dialog.Header>
        </div>
        <Dialog.Footer>
          <Button variant="outline" icon="plus" onClick={() => setSince(Date.now())}>
            Pair Another
          </Button>
          <Done />
        </Dialog.Footer>
      </>
    );
  }

  return (
    <>
      <Dialog.Header>
        <Dialog.Title xstyle={styles.centered}>Pair a Device</Dialog.Title>
        <Dialog.Description xstyle={styles.centered}>
          Open Nyte on a device in your tailnet and tap Scan QR code.
        </Dialog.Description>
      </Dialog.Header>
      <div {...props(styles.tile, address === undefined && styles.tilePending)}>
        <QrCode value={address === undefined ? PLACEHOLDER : pairingLink(address)} />
      </div>
      <div {...props(styles.identity)}>
        <span {...props(text.baseCompact, styles.name)}>
          <Icon name="laptop" size="md" />
          {label}
        </span>
        <span {...props(text.sm, address === undefined ? styles.pending : styles.address)}>
          {address === undefined ? "Getting the address…" : new URL(address).host}
        </span>
      </div>
      <Dialog.Footer>
        {address !== undefined && (
          <CopyButton label="Link" value={pairingLink(address)} text="Copy Link" />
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

function QrCode({ value }: { readonly value: string }): ReactElement {
  // oxlint-disable-next-line typescript/no-unsafe-enum-assignment -- toqr declares ECLevel without exporting it; 2 is level H, which reads with the centre cleared
  const modules = toQR(value, 2);
  const size = Math.sqrt(modules.length);
  const hole = (size - HOLE) / 2;
  const middle = size / 2;
  const lines = Array.from({ length: size }, (_, index) => index);

  const drawn = (x: number, y: number): boolean =>
    x >= 0 &&
    x < size &&
    modules[y * size + x] === 1 &&
    !((x < FINDER && (y < FINDER || y >= size - FINDER)) || (x >= size - FINDER && y < FINDER)) &&
    !(x >= hole && x < hole + HOLE && y >= hole && y < hole + HOLE);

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
      <rect
        x={hole + 1}
        y={hole + 1}
        width={HOLE - 2}
        height={HOLE - 2}
        rx={2}
        {...props(styles.fill)}
      />
      <path
        d={MOON}
        transform={`translate(${String(middle - 1.75)} ${String(middle - 1.75)}) scale(0.175)`}
        {...props(styles.moon)}
      />
    </svg>
  );
}

const styles = create({
  popup: {
    width: "min(300px, calc(100vw - 48px))",
    paddingBlockStart: space.s4,
    paddingInline: space.s3,
    paddingBlockEnd: space.s3,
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
  moon: { fill: role.bgElevated },
  identity: { display: "flex", flexDirection: "column", alignItems: "center", gap: space.s0_5 },
  name: {
    display: "inline-flex",
    alignItems: "center",
    gap: space.s1_5,
    color: role.contentPrimary,
    fontWeight: type.weightMedium,
  },
  address: { fontFamily: type.fontMono, color: role.contentSecondary },
  pending: { color: role.contentTertiary },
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
