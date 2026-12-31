import { platformColors, platformScopes } from "@nyte-ai/ui/platform-colors";
import { platformRamps } from "@nyte-ai/ui/platform-ramps";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { text } from "@nyte-ai/ui/styles/text.stylex";
import { motion, role, shadow, strokeWidth, type } from "@nyte-ai/ui/styles/vars.stylex";
import { intent } from "@nyte-ai/ui/surface-theme";
import { create, props, when } from "@stylexjs/stylex";
import type { ReactNode } from "react";
import { atDefaultSize, declaredToken } from "~/lib/design-tokens";
import type { DeclaredToken } from "~/lib/design-tokens";
import { motionRow } from "./markers.stylex";

type RoleName = keyof typeof platformColors.light;

const roleNames = Object.keys(platformColors.light).filter(
  (name): name is RoleName => name in platformColors.light,
);

type RoleGroup =
  | "content"
  | "fill"
  | "stroke"
  | "surface"
  | "material"
  | "action"
  | "control"
  | "data"
  | "utility";

function roleGroup(name: RoleName): RoleGroup {
  if (name.startsWith("content")) return "content";
  if (name.startsWith("fill")) return "fill";
  if (name.startsWith("stroke")) return "stroke";
  if (name.startsWith("bgControl")) return "control";
  if (name === "bgInteractiveStrong" || name.startsWith("button")) return "action";
  if (name.endsWith("Material") || name === "windowWash") return "material";
  if (name.startsWith("bg")) return "surface";
  if (name === "chartSeries") return "data";
  return "utility";
}

function kebab(name: string): string {
  return name.replaceAll(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`);
}

function Value({ children }: { children: ReactNode }) {
  return <code {...props(text.code, styles.value)}>{children}</code>;
}

function Swatch({
  name,
  fill,
  light,
  dark,
}: {
  name: string;
  fill: ReactNode;
  light: string;
  dark: string;
}) {
  return (
    <div {...props(styles.swatch)}>
      {fill}
      <div {...props(styles.swatchText)}>
        <span title={name} {...props(text.sm, styles.swatchName)}>
          {name}
        </span>
        <span {...props(text.xs, styles.swatchValue)}>
          <span data-scheme="light">{light}</span>
          <span data-scheme="dark">{dark}</span>
        </span>
      </div>
    </div>
  );
}

export function Swatches({ group }: { group: RoleGroup }) {
  return (
    <div {...props(styles.swatchGrid)}>
      {roleNames
        .filter((name) => roleGroup(name) === group)
        .map((name) => (
          <Swatch
            key={name}
            name={name}
            light={platformColors.light[name]}
            dark={platformColors.dark[name]}
            fill={<span {...props(styles.swatchFill(`var(--nyte-${kebab(name)})`))} />}
          />
        ))}
    </div>
  );
}

type Hue = keyof typeof platformRamps;

const hues = Object.keys(platformRamps).filter((hue): hue is Hue => hue in platformRamps);

export function Ramps() {
  return (
    <div {...props(styles.ramps)}>
      {hues.map((hue) => (
        <div key={hue} {...props(styles.ramp)}>
          <span {...props(text.sm, styles.swatchName)}>{hue}</span>
          <span {...props(styles.rampStrip)}>
            {Object.entries(platformRamps[hue].opaque).map(([step, color]) => (
              <span key={step} title={`${step} ${color}`} {...props(styles.rampStep(color))} />
            ))}
          </span>
        </div>
      ))}
    </div>
  );
}

const intents = [
  { name: "primary", hue: "blue" },
  { name: "success", hue: "green" },
  { name: "warning", hue: "yellow" },
  { name: "danger", hue: "red" },
] as const;

export function IntentSwatches() {
  return (
    <div {...props(styles.swatchGrid)}>
      {intents.map(({ name, hue }) => (
        <Swatch
          key={name}
          name={`intent.${name}`}
          light={platformScopes.light[hue].contentSecondary}
          dark={platformScopes.dark[hue].contentSecondary}
          fill={<span {...props(intent[name], styles.swatchFill(role.contentSecondary))} />}
        />
      ))}
    </div>
  );
}

function Fine({ token }: { token: DeclaredToken }) {
  return (
    <>
      <Value>{token.value}</Value>
      {token.coarse ? (
        <span {...props(styles.coarse)}>
          {" "}
          · touch <Value>{token.coarse}</Value>
        </span>
      ) : null}
    </>
  );
}

const radiusCorners = create({
  indicator: { borderRadius: radius.indicator },
  control: { borderRadius: radius.control },
  card: { borderRadius: radius.card },
  surface: { borderRadius: radius.surface },
  pill: { borderRadius: radius.pill },
});

const radii = [
  {
    name: "Indicator",
    handle: "radius.indicator",
    token: "--nyte-shape-indicator",
    corner: radiusCorners.indicator,
  },
  {
    name: "Control",
    handle: "radius.control",
    token: "--nyte-shape-control",
    corner: radiusCorners.control,
  },
  {
    name: "Card",
    handle: "radius.card",
    token: "--nyte-shape-card",
    corner: radiusCorners.card,
  },
  {
    name: "Surface",
    handle: "radius.surface",
    token: "--nyte-shape-surface",
    corner: radiusCorners.surface,
  },
  {
    name: "Pill",
    handle: "radius.pill",
    token: "--nyte-shape-pill",
    corner: radiusCorners.pill,
  },
] as const;

export function RadiusScale() {
  return (
    <div {...props(styles.tileGrid, styles.tileGridThree)}>
      {radii.map((item) => (
        <figure key={item.handle} {...props(styles.tile)}>
          <div {...props(styles.radiusCorner, item.corner)} />
          <TileCaption
            name={item.name}
            value={
              item.handle === "radius.pill"
                ? "pill"
                : atDefaultSize(declaredToken(item.token).value)
            }
            handle={item.handle}
          />
        </figure>
      ))}
    </div>
  );
}

function TileCaption({ name, value, handle }: { name: string; value?: string; handle: string }) {
  return (
    <figcaption {...props(styles.tileCaption)}>
      <span {...props(styles.tileHead)}>
        <span {...props(text.base, styles.tileName)}>{name}</span>
        {value ? <span {...props(text.sm, styles.tileValue)}>{value}</span> : null}
      </span>
      <code {...props(text.sm, styles.tileHandle)}>{handle}</code>
    </figcaption>
  );
}

export function TargetRows() {
  return (
    <TokenRows
      rows={[
        ["Minimum hit area", "--nyte-target-min"],
        ["Gap between controls", "--nyte-target-gap"],
      ]}
    />
  );
}

function TokenRows({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <div className="doc-table-scroll">
      <table>
        <thead>
          <tr>
            <th>Part</th>
            <th>Token</th>
            <th>Value</th>
          </tr>
        </thead>
        <tbody>
          {rows.map(([label, name]) => (
            <tr key={name}>
              <td>{label}</td>
              <td>
                <code>{name}</code>
              </td>
              <td>
                <Fine token={declaredToken(name)} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const spaces = [
  ["px", space.px, "1px"],
  ["s0_5", space.s0_5, "0.5"],
  ["s1", space.s1, "1"],
  ["s1_5", space.s1_5, "1.5"],
  ["s2", space.s2, "2"],
  ["s2_5", space.s2_5, "2.5"],
  ["s3", space.s3, "3"],
  ["s4", space.s4, "4"],
  ["s5", space.s5, "5"],
  ["s6", space.s6, "6"],
  ["s8", space.s8, "8"],
] as const;

export function SpaceScale() {
  const unit = Number.parseFloat(declaredToken("--nyte-space-unit").value);
  return (
    <div className="doc-table-scroll">
      <table>
        <thead>
          <tr>
            <th>Handle</th>
            <th>Units</th>
            <th>Value</th>
            <th aria-label="Specimen" />
          </tr>
        </thead>
        <tbody>
          {spaces.map(([name, value, units]) => (
            <tr key={name}>
              <td>
                <code>space.{name}</code>
              </td>
              <td>{units === "1px" ? "hairline" : `× ${units}`}</td>
              <td>
                <Value>{units === "1px" ? "1px" : `${Number(units) * unit}px`}</Value>
              </td>
              <td>
                <span {...props(styles.spaceBar(value))} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const textStyles = [
  {
    name: "xs",
    group: "caption",
    label: "Small caption",
    style: text.xs,
    size: "--nyte-font-size-xs",
    leading: "--nyte-line-height-xs",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "xsRelaxed",
    group: "caption",
    label: "Relaxed small caption",
    style: text.xsRelaxed,
    size: "--nyte-font-size-xs",
    leading: "--nyte-line-height-sm",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "sm",
    group: "caption",
    label: "Large caption",
    style: text.sm,
    size: "--nyte-font-size-sm",
    leading: "--nyte-line-height-sm",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "smRelaxed",
    group: "caption",
    label: "Relaxed large caption",
    style: text.smRelaxed,
    size: "--nyte-font-size-sm",
    leading: "--nyte-line-height-base",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "baseCompact",
    group: "text",
    label: "Compact text",
    style: text.baseCompact,
    size: "--nyte-font-size-base",
    leading: "--nyte-line-height-sm",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "base",
    group: "text",
    label: "Base text",
    style: text.base,
    size: "--nyte-font-size-base",
    leading: "--nyte-line-height-base",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "prose",
    group: "text",
    label: "Prose text",
    style: text.prose,
    size: "--nyte-font-size-base",
    leading: "--nyte-line-height-prose",
    tracking: "--nyte-letter-spacing-base",
  },
  {
    name: "lg",
    group: "text",
    label: "Large text",
    style: text.lg,
    size: "--nyte-font-size-lg",
    leading: "--nyte-line-height-lg",
    tracking: "--nyte-letter-spacing-lg",
  },
  {
    name: "xl",
    group: "heading",
    label: "Heading 3",
    style: text.xl,
    size: "--nyte-font-size-xl",
    leading: "--nyte-line-height-xl",
    tracking: "--nyte-letter-spacing-lg",
  },
  {
    name: '["2xl"]',
    group: "heading",
    label: "Heading 2",
    style: text["2xl"],
    size: "--nyte-font-size-2xl",
    leading: "--nyte-line-height-2xl",
    tracking: "--nyte-letter-spacing-lg",
  },
  {
    name: '["3xl"]',
    group: "heading",
    label: "Heading 1",
    style: text["3xl"],
    size: "--nyte-font-size-3xl",
    leading: "--nyte-line-height-3xl",
    tracking: "--nyte-letter-spacing-lg",
  },
  {
    name: "code",
    group: "text",
    label: "Code text",
    style: text.code,
    size: "--nyte-font-size-code",
    leading: "--nyte-line-height-code",
    tracking: undefined,
  },
] as const;

function SpecimenList({ children }: { children: ReactNode }) {
  return <div {...props(hairline.ringAfter, styles.specimenList)}>{children}</div>;
}

function SpecimenRow({ sample, tags }: { sample: ReactNode; tags: readonly string[] }) {
  return (
    <div {...props(hairline.blockStartBetween, styles.specimenRow)}>
      <div {...props(styles.specimenSample)}>{sample}</div>
      <div {...props(styles.specimenTags)}>
        {tags.map((tag) => (
          <code key={tag} {...props(text.sm, styles.specimenTag)}>
            {tag}
          </code>
        ))}
      </div>
    </div>
  );
}

const pangram = "The quick brown fox jumps over the lazy dog";

export function TypeScale({ group }: { group: "heading" | "text" | "caption" }) {
  const rows = textStyles
    .filter((item) => item.group === group)
    .toReversed()
    .toSorted((a, b) => Number(a.name === "code") - Number(b.name === "code"));

  return (
    <SpecimenList>
      {rows.map((item) => (
        <SpecimenRow
          key={item.name}
          sample={<p {...props(item.style, styles.sampleText)}>{item.label}</p>}
          tags={[
            `text${item.name.startsWith("[") ? "" : "."}${item.name}`,
            `${atDefaultSize(declaredToken(item.size).value)}/${atDefaultSize(declaredToken(item.leading).value)}`,
          ]}
        />
      ))}
    </SpecimenList>
  );
}

const faces = {
  inter: {
    handle: "type.uiFontInter",
    style: type.uiFontInter,
    mono: false,
    weights: ["weightRegular", "weightMedium", "weightSemibold"],
  },
  jetbrainsMono: {
    handle: "type.codeFontJetbrainsMono",
    style: type.codeFontJetbrainsMono,
    mono: true,
    weights: ["weightRegular", "weightMedium", "weightSemibold"],
  },
  systemMono: {
    handle: "type.codeFontSystem",
    style: type.codeFontSystem,
    mono: true,
    weights: ["weightRegular", "weightSemibold"],
  },
} as const;

const weightNames = {
  weightRegular: "Regular",
  weightMedium: "Medium",
  weightSemibold: "Semibold",
} as const;

const weightSizes = { xl: text.xl, lg: text.lg, sm: text.sm } as const;

export function TypeWeights({ size }: { size: keyof typeof weightSizes }) {
  return (
    <SpecimenList>
      {faces.inter.weights.map((weight) => (
        <SpecimenRow
          key={weight}
          sample={
            <p {...props(weightSizes[size], styles.sampleText, styles.weight(type[weight]))}>
              {weightNames[weight]}
            </p>
          }
          tags={[`type.${weight}`]}
        />
      ))}
    </SpecimenList>
  );
}

export function FontFace({ face }: { face: keyof typeof faces }) {
  const item = faces[face];

  return (
    <SpecimenList>
      {item.weights.map((weight) => (
        <SpecimenRow
          key={weight}
          sample={
            <p
              {...props(
                text.lg,
                styles.sampleText,
                styles.family(item.style),
                item.mono && styles.monoFeatures,
                styles.weight(type[weight]),
              )}
            >
              {pangram}
            </p>
          }
          tags={[`type.${weight}`]}
        />
      ))}
    </SpecimenList>
  );
}

const shadows = [
  {
    name: "Small",
    handle: "shadow.shadowSm",
    token: "--nyte-shadow-sm",
    value: shadow.shadowSm,
  },
  {
    name: "Outline",
    handle: "shadow.shadowMdOutline",
    token: "--nyte-shadow-md-outline",
    value: shadow.shadowMdOutline,
  },
  {
    name: "Large",
    handle: "shadow.shadowLg",
    token: "--nyte-shadow-lg",
    value: shadow.shadowLg,
  },
  {
    name: "Extra large",
    handle: "shadow.shadowXl",
    token: "--nyte-shadow-xl",
    value: shadow.shadowXl,
  },
] as const;

export function ShadowScale() {
  return (
    <div {...props(styles.tileGrid, styles.tileGridTwo)}>
      {shadows.map((item) => (
        <figure key={item.handle} {...props(styles.tile)}>
          <div {...props(styles.shadowCard(item.value))} />
          <TileCaption name={item.name} handle={item.handle} />
        </figure>
      ))}
    </div>
  );
}

const durations = [
  {
    handle: "durationInstant",
    token: "--nyte-duration-instant",
    value: motion.durationInstant,
    use: "Kbd and menu press feedback",
  },
  {
    handle: "durationFast",
    token: "--nyte-duration-fast",
    value: motion.durationFast,
    use: "Buttons, menus, meters",
  },
  {
    handle: "durationNormal",
    token: "--nyte-duration-normal",
    value: motion.durationNormal,
    use: "Collapsibles, toasts, the sidebar",
  },
  {
    handle: "durationSlow",
    token: "--nyte-duration-slow",
    value: motion.durationSlow,
    use: "Popovers, dialogs, switches, the sidebar",
  },
] as const;

const easings = [
  {
    handle: "easeOut",
    token: "--nyte-easing-out",
    value: motion.easeOut,
    use: "Buttons, rows",
  },
  {
    handle: "easeOutQuint",
    token: "--nyte-easing-out-quint",
    value: motion.easeOutQuint,
    use: "Menus, select, the command palette",
  },
  {
    handle: "easeStandard",
    token: "--nyte-easing-standard",
    value: motion.easeStandard,
    use: "Popovers, dialogs, preview cards",
  },
  {
    handle: "easeInOutStrong",
    token: "--nyte-easing-in-out-strong",
    value: motion.easeInOutStrong,
    use: "The switch knob",
  },
] as const;

export function MotionScale() {
  return (
    <div className="doc-table-scroll">
      <table>
        <thead>
          <tr>
            <th>Handle</th>
            <th>Value</th>
            <th>Used by</th>
            <th aria-label="Specimen" />
          </tr>
        </thead>
        <tbody>
          {durations.map((item) => (
            <tr key={item.handle} {...props(motionRow)}>
              <td>
                <code>motion.{item.handle}</code>
              </td>
              <td>
                <Value>{declaredToken(item.token).value}</Value>
              </td>
              <td>{item.use}</td>
              <td>
                <span {...props(styles.track)}>
                  <span {...props(styles.puck(item.value, motion.easeOut))} />
                </span>
              </td>
            </tr>
          ))}
          {easings.map((item) => (
            <tr key={item.handle} {...props(motionRow)}>
              <td>
                <code>motion.{item.handle}</code>
              </td>
              <td>
                <Value>{declaredToken(item.token).value}</Value>
              </td>
              <td>{item.use}</td>
              <td>
                <span {...props(styles.track)}>
                  <span {...props(styles.puck(motion.durationSlow, item.value))} />
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const styles = create({
  swatchGrid: {
    display: "grid",
    gridTemplateColumns: "repeat(auto-fill, minmax(168px, 1fr))",
    columnGap: space.s4,
    rowGap: space.s6,
  },
  swatch: { display: "flex", flexDirection: "column", gap: space.s2, minWidth: 0 },
  swatchFill: (color: string) => ({
    display: "block",
    height: `calc(${space.s8} * 2)`,
    borderRadius: radius.card,
    backgroundColor: color,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
  }),
  swatchText: { display: "flex", flexDirection: "column", minWidth: 0 },
  swatchName: {
    fontWeight: type.weightMedium,
    color: role.contentPrimary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  swatchValue: {
    fontFamily: type.fontMono,
    color: role.contentTertiary,
  },
  ramps: { display: "flex", flexDirection: "column", gap: space.s3 },
  ramp: {
    display: "grid",
    gridTemplateColumns: "72px minmax(0, 1fr)",
    alignItems: "center",
    gap: space.s4,
  },
  rampStrip: {
    display: "flex",
    height: space.s8,
    overflow: "hidden",
    borderRadius: radius.control,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
  },
  rampStep: (color: string) => ({ flex: 1, backgroundColor: color }),
  value: {
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
  coarse: {
    color: role.contentTertiary,
    whiteSpace: "nowrap",
  },
  tileGrid: { display: "grid", rowGap: space.s8 },
  tileGridTwo: {
    gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))",
    columnGap: space.s4,
  },
  tileGridThree: {
    gridTemplateColumns: "repeat(auto-fill, minmax(180px, 1fr))",
    columnGap: `calc(${space.s6} * 2)`,
  },
  tile: { display: "flex", flexDirection: "column", gap: space.s4, margin: 0, minWidth: 0 },
  tileCaption: { display: "flex", flexDirection: "column", gap: space.s1 },
  tileHead: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: space.s3,
  },
  tileName: { fontWeight: type.weightMedium, color: role.contentPrimary },
  tileValue: {
    fontFamily: type.fontMono,
    color: role.contentTertiary,
  },
  tileHandle: {
    fontFamily: type.fontMono,
    color: role.contentSecondary,
  },
  radiusCorner: {
    height: `calc(${space.s6} * 4)`,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: "transparent",
    backgroundImage: `linear-gradient(to top right, ${role.fillTertiary}, transparent 60%), linear-gradient(${role.bgChrome}, ${role.bgChrome}), linear-gradient(to top right, ${role.strokeSecondary}, transparent 55%)`,
    backgroundOrigin: "border-box",
    backgroundClip: "padding-box, padding-box, border-box",
  },
  shadowCard: (value: string) => ({
    height: `calc(${space.s6} * 4 + ${space.s4})`,
    borderRadius: radius.card,
    backgroundColor: role.bgElevated,
    boxShadow: value,
  }),
  spaceBar: (value: string) => ({
    display: "block",
    width: value,
    height: space.s3,
    backgroundColor: role.chartSeries,
  }),
  specimenList: {
    "--nyte-hairline-elevation": shadow.shadowSm,
    position: "relative",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    borderRadius: radius.surface,
    backgroundColor: role.bgElevated,
  },
  specimenRow: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s4,
    minHeight: `calc(${space.s6} * 2)`,
    paddingInline: space.s4,
    paddingBlock: space.s4,
  },
  specimenSample: { minWidth: 0 },
  sampleText: {
    margin: 0,
    color: role.contentPrimary,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
  },
  specimenTags: { display: "flex", flexShrink: 0, gap: space.s1_5 },
  specimenTag: {
    paddingInline: space.s1_5,
    paddingBlock: space.s0_5,
    borderRadius: radius.indicator,
    backgroundColor: role.bgElevated,
    boxShadow: `inset 0 0 0 ${strokeWidth.hairline} ${role.strokeTertiary}, ${shadow.shadowSm}`,
    fontFamily: type.fontMono,
    color: role.contentSecondary,
    whiteSpace: "nowrap",
  },
  family: (fontFamily: string) => ({ fontFamily }),
  monoFeatures: { fontFeatureSettings: "normal" },
  weight: (fontWeight: string) => ({ fontWeight }),
  track: {
    display: "block",
    position: "relative",
    width: 64,
    height: space.s2,
    borderRadius: radius.pill,
    backgroundColor: role.bgMutedTranslucent,
  },
  puck: (duration: string, easing: string) => ({
    position: "absolute",
    insetBlock: 0,
    insetInlineStart: 0,
    width: space.s4,
    borderRadius: radius.pill,
    backgroundColor: role.contentAccent,
    transform: {
      default: null,
      [when.ancestor(":hover", motionRow)]: {
        default: null,
        "@media (hover: hover) and (pointer: fine)": "translateX(48px)",
      },
    },
    transitionProperty: "transform",
    transitionDuration: { default: duration, "@media (prefers-reduced-motion: reduce)": "0s" },
    transitionTimingFunction: easing,
  }),
});
