import { Button } from "@nyte-ai/ui/button";
import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import type { IconName } from "@nyte-ai/ui/icon";
import { Kbd } from "@nyte-ai/ui/kbd";
import { useState } from "react";

interface PaletteCommand {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
  readonly keys?: readonly string[];
}

const commands: readonly PaletteCommand[] = [
  { id: "new-chat", label: "New chat", icon: "new-chat", keys: ["⌘", "N"] },
  { id: "open-file", label: "Open file", icon: "file", keys: ["⌘", "P"] },
  { id: "settings", label: "Open settings", icon: "settings", keys: ["⌘", ","] },
  { id: "archive-chat", label: "Archive chat", icon: "archive" },
];

export function Component() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");

  const normalized = query.trim().toLowerCase();
  const matches = commands.filter((command) => command.label.toLowerCase().includes(normalized));

  return (
    <Command.Root
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
    >
      <Command.Trigger render={<Button variant="outline">Search Commands</Button>} />
      <Command.Popup
        title="Search Commands"
        items={matches.map((command) => command.id)}
        value={query}
        onValueChange={setQuery}
      >
        <Command.Input
          aria-label="Search commands"
          placeholder="Search commands"
          trailing={<Kbd keys={["⌘", "K"]} variant="plain" />}
        />
        <Command.List>
          <Command.Empty>{`No commands match "${query}". Try another search.`}</Command.Empty>
          {matches.length > 0 && (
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
          )}
        </Command.List>
        <Command.Footer />
      </Command.Popup>
    </Command.Root>
  );
}
