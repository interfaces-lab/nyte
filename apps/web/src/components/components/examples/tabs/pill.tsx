import { Tabs } from "@nyte-ai/ui/tabs";

export function Component() {
  return (
    <Tabs.Root variant="pill" defaultValue="plugins">
      <Tabs.List aria-label="Inventory">
        <Tabs.Tab value="plugins">Plugins</Tabs.Tab>
        <Tabs.Tab value="skills">Skills</Tabs.Tab>
        <Tabs.Tab value="settings">Settings</Tabs.Tab>
        <Tabs.Tab value="archived" disabled>
          Archived
        </Tabs.Tab>
      </Tabs.List>
    </Tabs.Root>
  );
}
