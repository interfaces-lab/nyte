import { Avatar, AvatarFallback, AvatarImage } from "@nyte-ai/ui/avatar";
import { Button } from "@nyte-ai/ui/button";
import { BarChart, Sparkline } from "@nyte-ai/ui/chart";
import type { ChartBucket, ChartSeries } from "@nyte-ai/ui/chart";
import { Collapsible } from "@nyte-ai/ui/collapsible";
import { Command } from "@nyte-ai/ui/command";
import { Icon, PanelToggleIcon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Meter } from "@nyte-ai/ui/meter";
import { Row } from "@nyte-ai/ui/row";
import { Slider } from "@nyte-ai/ui/slider";
import { Tabs } from "@nyte-ai/ui/tabs";
import { toast } from "@nyte-ai/ui/toast";
import { control, glyph, radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useState } from "react";
import type { ReactElement } from "react";
import { Component as AutocompleteDemo } from "~/components/components/examples/autocomplete/default";
import { Component as CheckboxDemo } from "~/components/components/examples/checkbox/default";
import { Component as ContextMenuDemo } from "~/components/components/examples/context-menu/default";
import { Component as DialogDemo } from "~/components/components/examples/dialog/default";
import { Component as KbdDemo } from "~/components/components/examples/kbd/default";
import { Component as MenuDemo } from "~/components/components/examples/menu/default";
import { Component as NumberFieldDemo } from "~/components/components/examples/number-field/default";
import { Component as PopoverDemo } from "~/components/components/examples/popover/default";
import { Component as PreviewCardDemo } from "~/components/components/examples/preview-card/default";
import { Component as SelectDemo } from "~/components/components/examples/select/default";
import { Component as SpinnerDemo } from "~/components/components/examples/spinner/default";
import { Component as SwitchDemo } from "~/components/components/examples/switch/default";
import { Component as ToggleGroupDemo } from "~/components/components/examples/toggle/group";
import { Component as ToolbarDemo } from "~/components/components/examples/toolbar/default";
import { Component as TooltipDemo } from "~/components/components/examples/tooltip/default";

const styles = create({
  stack: { display: "flex", flexDirection: "column", gap: space.s3, width: "100%", maxWidth: 240 },
  row: { display: "flex", alignItems: "center", gap: space.s2 },
  avatars: { display: "flex", alignItems: "center", gap: space.s2 },
  chart: { display: "flex", flexDirection: "column", gap: space.s3, width: "100%", maxWidth: 260 },
  chartFoot: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s3,
    color: role.contentSecondary,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  collapsible: { display: "flex", flexDirection: "column", width: "100%", maxWidth: 240 },
  collapsiblePanel: {
    marginBlockStart: space.s1,
    paddingInlineStart: `calc(${glyph["2xs"]} + ${space.s1})`,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  icons: { display: "grid", gridTemplateColumns: `repeat(4, ${control.heightLg})`, gap: space.s2 },
  iconCell: {
    display: "grid",
    placeItems: "center",
    width: control.heightLg,
    height: control.heightLg,
    borderRadius: radius.control,
    color: role.contentSecondary,
    backgroundColor: role.bgMutedTranslucent,
  },
  rows: {
    display: "flex",
    flexDirection: "column",
    gap: space.px,
    width: "100%",
    maxWidth: 240,
    padding: space.s1,
    borderRadius: radius.control,
    backgroundColor: role.sidebarMaterial,
    boxShadow: `inset 0 0 0 1px ${role.strokeQuaternary}`,
    color: role.contentSecondary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  slider: { display: "flex", flexDirection: "column", gap: space.s1, width: "100%", maxWidth: 220 },
  sliderHead: { display: "flex", alignItems: "baseline", justifyContent: "space-between" },
});

function AvatarSpecimen() {
  return (
    <div {...props(styles.avatars)}>
      <Avatar size="lg">
        <AvatarImage src="https://github.com/interfaces-lab.png" alt="interfaces-lab" />
        <AvatarFallback>IL</AvatarFallback>
      </Avatar>
      <Avatar size="lg" tone="orange">
        <AvatarFallback>OR</AvatarFallback>
      </Avatar>
      <Avatar size="md" tone="blue">
        <AvatarFallback>BL</AvatarFallback>
      </Avatar>
      <Avatar size="sm" tone="violet" corners="rounded">
        <AvatarFallback>VI</AvatarFallback>
      </Avatar>
      <Avatar size="xs" tone="green" corners="rounded">
        <AvatarFallback>GR</AvatarFallback>
      </Avatar>
    </div>
  );
}

function ButtonSpecimen() {
  return (
    <div {...props(styles.row)}>
      <Button variant="solid" tone="primary">
        Commit
      </Button>
      <Button variant="outline">Cancel</Button>
      <Button iconOnly icon="more-horizontal" aria-label="More actions" />
    </div>
  );
}

const usage = [
  { key: "input", label: "Input", tint: "blue" },
  { key: "output", label: "Output", tint: "purple" },
] satisfies readonly ChartSeries[];

const week = [
  { key: "mon", label: "Mon", values: [1200, 400] },
  { key: "tue", label: "Tue", values: [1800, 600] },
  { key: "wed", label: "Wed", values: [900, 300] },
  { key: "thu", label: "Thu", values: [2200, 900] },
  { key: "fri", label: "Fri", values: [1600, 700] },
  { key: "sat", label: "Sat", values: [500, 200] },
  { key: "sun", label: "Sun", values: [700, 250] },
] satisfies readonly ChartBucket[];

function ChartSpecimen() {
  return (
    <div {...props(styles.chart)}>
      <BarChart
        label="Daily token usage this week"
        series={usage}
        buckets={week}
        format={(value) => `${value.toLocaleString("en-US")} tokens`}
        height={72}
        ticks={7}
      />
      <div {...props(styles.chartFoot)}>
        <span>Requests 42</span>
        <Sparkline values={[2, 8, 4, 6, 10, 5, 7]} tint="blue" />
      </div>
    </div>
  );
}

function CollapsibleSpecimen() {
  return (
    <Collapsible.Root defaultOpen xstyle={styles.collapsible}>
      <Collapsible.Trigger>
        <Collapsible.Chevron />
        Advanced settings
      </Collapsible.Trigger>
      <Collapsible.Panel xstyle={styles.collapsiblePanel}>
        Tools run without a prompt while this session is trusted.
      </Collapsible.Panel>
    </Collapsible.Root>
  );
}

const commands: readonly {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly keys: readonly string[];
}[] = [
  { id: "new-chat", label: "New chat", icon: "new-chat", keys: ["⌘", "N"] },
  { id: "open-folder", label: "Open folder", icon: "folder-open", keys: ["⌘", "O"] },
  { id: "settings", label: "Settings", icon: "settings", keys: ["⌘", ","] },
];

function CommandSpecimen() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const matches = commands.filter((command) =>
    command.label.toLowerCase().includes(query.toLowerCase()),
  );

  return (
    <Command.Root open={open} onOpenChange={setOpen}>
      <Command.Trigger
        render={
          <Button variant="outline" icon="command">
            Run a Command
          </Button>
        }
      />
      <Command.Popup
        title="Run a command"
        items={matches.map((command) => command.id)}
        value={query}
        onValueChange={setQuery}
      >
        <Command.Input aria-label="Search commands" placeholder="Open folder" />
        <Command.List>
          <Command.Empty>
            {`No commands match “${query}”. Try another name or clear the search.`}
          </Command.Empty>
          <Command.Group heading="Commands">
            {matches.map((command) => (
              <Command.Item
                key={command.id}
                value={command.id}
                leading={<Icon name={command.icon} size="md" />}
                shortcut={command.keys}
                onClick={() => setOpen(false)}
              >
                {command.label}
              </Command.Item>
            ))}
          </Command.Group>
        </Command.List>
      </Command.Popup>
    </Command.Root>
  );
}

const glyphs: readonly IconName[] = [
  "folder",
  "git-branch",
  "console",
  "sparkle",
  "pencil",
  "bolt",
  "globe",
  "settings",
];

function IconSpecimen() {
  const [visible, setVisible] = useState(true);

  return (
    <div {...props(styles.icons)}>
      {glyphs.map((name) => (
        <span key={name} {...props(styles.iconCell)}>
          <Icon name={name} size="md" />
        </span>
      ))}
      <Button
        iconOnly
        aria-label={visible ? "Hide sidebar" : "Show sidebar"}
        onClick={() => setVisible(!visible)}
      >
        <PanelToggleIcon side="left" visible={visible} />
      </Button>
    </div>
  );
}

function InputSpecimen() {
  return (
    <div {...props(styles.stack)}>
      <Input placeholder="Release notes" aria-label="Chat name" />
      <InputGroup>
        <Icon name="search" size="xs" />
        <Input placeholder="README.md" aria-label="Search workspace" />
      </InputGroup>
    </div>
  );
}

function MeterSpecimen() {
  return (
    <div {...props(styles.stack)}>
      <Meter.Root value={64}>
        <Meter.Label>Storage used</Meter.Label>
        <Meter.Value />
        <Meter.Track>
          <Meter.Indicator />
        </Meter.Track>
      </Meter.Root>
    </div>
  );
}

const sessions = [
  { id: "onboarding", title: "Onboarding flow", updatedAt: "2m" },
  { id: "migration", title: "Schema migration", updatedAt: "1h" },
  { id: "release", title: "Release notes", updatedAt: "1d" },
];

function RowSpecimen() {
  const [currentId, setCurrentId] = useState("migration");

  return (
    <div {...props(styles.rows)}>
      {sessions.map((session) => (
        <Row key={session.id} interactive selected={session.id === currentId}>
          <Row.Primary
            aria-current={session.id === currentId ? "page" : undefined}
            onClick={() => setCurrentId(session.id)}
          >
            <Row.Leading>
              <Icon name="new-chat" size="sm" />
            </Row.Leading>
            <Row.Label>{session.title}</Row.Label>
            <Row.Meta>{session.updatedAt}</Row.Meta>
          </Row.Primary>
        </Row>
      ))}
    </div>
  );
}

function SliderSpecimen() {
  return (
    <Slider.Root defaultValue={40} thumbAlignment="edge" {...props(styles.slider)}>
      <div {...props(styles.sliderHead)}>
        <Slider.Label>Intensity</Slider.Label>
        <Slider.Value />
      </div>
      <Slider.Control>
        <Slider.Track>
          <Slider.Indicator />
          <Slider.Thumb />
        </Slider.Track>
      </Slider.Control>
    </Slider.Root>
  );
}

function SpinnerSpecimen() {
  return (
    <>
      <SpinnerDemo />
      <span className="design-magnify">
        <SpinnerDemo />
      </span>
    </>
  );
}

function TabsSpecimen() {
  return (
    <Tabs.Root variant="segmented" defaultValue="spend">
      <Tabs.List aria-label="Usage">
        <Tabs.Tab value="spend">Spend</Tabs.Tab>
        <Tabs.Tab value="limits">Limits</Tabs.Tab>
        <Tabs.Tab value="tools">Tools</Tabs.Tab>
      </Tabs.List>
    </Tabs.Root>
  );
}

function ToastSpecimen() {
  return (
    <div {...props(styles.row)}>
      <Button variant="outline" onClick={() => toast.add({ title: "Workspace saved" })}>
        Save
      </Button>
      <Button
        variant="outline"
        onClick={() =>
          toast.add({
            type: "error",
            title: "Couldn’t confirm the save",
            description:
              "The request timed out. Check whether your changes were saved before saving again.",
          })
        }
      >
        Fail
      </Button>
    </div>
  );
}

/** The specimen of each component page, by the page's slug, for its tile on the design home. */
export const componentSpecimens = {
  autocomplete: AutocompleteDemo,
  avatar: AvatarSpecimen,
  button: ButtonSpecimen,
  chart: ChartSpecimen,
  checkbox: CheckboxDemo,
  collapsible: CollapsibleSpecimen,
  command: CommandSpecimen,
  "context-menu": ContextMenuDemo,
  dialog: DialogDemo,
  icon: IconSpecimen,
  input: InputSpecimen,
  kbd: KbdDemo,
  menu: MenuDemo,
  meter: MeterSpecimen,
  "number-field": NumberFieldDemo,
  popover: PopoverDemo,
  "preview-card": PreviewCardDemo,
  row: RowSpecimen,
  select: SelectDemo,
  slider: SliderSpecimen,
  spinner: SpinnerSpecimen,
  switch: SwitchDemo,
  tabs: TabsSpecimen,
  toast: ToastSpecimen,
  toggle: ToggleGroupDemo,
  toolbar: ToolbarDemo,
  tooltip: TooltipDemo,
} satisfies Readonly<Record<string, () => ReactElement>>;
