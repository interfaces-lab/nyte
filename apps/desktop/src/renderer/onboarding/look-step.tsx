import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role } from "@nyte-ai/ui/styles/vars.stylex";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ReactElement } from "react";
import { usePersisted } from "../lib/persisted.ts";
import { ModeRow, PresetRow, SharedAccentRow, UiFontRow } from "../settings/appearance.tsx";
import { SettingsSection } from "../settings/rows.tsx";
import { preferences, useAppearance } from "../theme/appearance-store.ts";
import { settings } from "../theme/schema.stylex.ts";
import { PageHeader } from "./page.tsx";
import type { Slot } from "./page.tsx";

/**
 * The look, chosen with Settings' own Appearance rows, beside the place the app shows in. The app
 * draws itself there (see FirstRun), so `onSlot` reports where that place is in the window.
 */
export function LookStep({
  onSlot,
}: {
  readonly onSlot: (slot: Slot | undefined) => void;
}): ReactElement {
  const shown = useAppearance().dark ? "dark" : "light";
  const custom = usePersisted(preferences.palette)[shown].preset === "custom";
  const place = useRef<HTMLDivElement>(null);
  const [window_, setWindow] = useState(() => ({ width: innerWidth, height: innerHeight }));

  useMountEffect(() => {
    const node = place.current;

    if (node === null) return undefined;
    const report = (): void => {
      const box = node.getBoundingClientRect();

      onSlot({ x: box.x, y: box.y, width: box.width, height: box.height });
    };
    const resize = (): void => {
      setWindow({ width: innerWidth, height: innerHeight });
      report();
    };
    const observer = new ResizeObserver(report);

    observer.observe(node);
    addEventListener("resize", resize);
    addEventListener("animationend", report, true);
    addEventListener("transitionend", report, true);

    return () => {
      observer.disconnect();
      removeEventListener("resize", resize);
      removeEventListener("animationend", report, true);
      removeEventListener("transitionend", report, true);
      onSlot(undefined);
    };
  });

  return (
    <div {...props(styles.page)}>
      <div {...props(styles.controls)}>
        <PageHeader title="Choose a look" lead="Change any of it later in Settings, Appearance." />
        <SettingsSection>
          <ModeRow />
          <PresetRow shown={shown} />
          {!custom && <SharedAccentRow shown={shown} />}
          <UiFontRow />
        </SettingsSection>
      </div>
      <div {...props(styles.stage)}>
        <div
          ref={place}
          aria-hidden
          data-onboarding-preview=""
          {...props(styles.place, styles.ratio(window_.width, window_.height))}
        />
      </div>
    </div>
  );
}

const styles = create({
  page: {
    display: "grid",
    gridTemplateColumns: `calc(6 * 72px + 5 * ${space.s3} + 2 * ${space.s4}) minmax(0, 1fr)`,
    gap: space.s8,
    height: "100%",
    paddingInline: space.s8,
  },
  controls: {
    display: "flex",
    flexDirection: "column",
    gap: settings.sectionGap,
    minHeight: 0,
    paddingBlock: settings.pagePaddingBlock,
    overflowY: "auto",
  },
  stage: {
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    paddingBlock: space.s8,
  },
  place: {
    width: "100%",
    borderRadius: radius.card,
    boxShadow: `0 ${space.s3} ${space.s8} ${role.bgScrim}`,
  },
  ratio: (width: number, height: number) => ({
    aspectRatio: `${String(width)} / ${String(height)}`,
  }),
});
