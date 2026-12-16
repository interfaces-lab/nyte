import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import type { NavSection } from "~/lib/docs";
import { useNav } from "~/lib/pages";

function matches(nav: readonly NavSection[], query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  return nav.flatMap((section) => {
    const items = section.items.flatMap((item) => {
      const terms = [item.title, section.label ?? "Introduction"].join(" ").toLowerCase();

      return words.every((word) => terms.includes(word))
        ? [
            {
              href: item.href,
              deeper: item.overview === true,
              title: section.label ? item.title : "Introduction",
            },
          ]
        : [];
    });

    return items.length > 0 ? [{ label: section.label, items }] : [];
  });
}

export function DesignSearch({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [query, setQuery] = useState("");
  const sections = matches(useNav().design, query);

  return (
    <Command.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) setQuery("");
      }}
    >
      <Command.Popup
        title="Search pages"
        items={sections.flatMap((section) => section.items.map((item) => item.href))}
        value={query}
        onValueChange={setQuery}
      >
        <Command.Input aria-label="Search pages" placeholder="Search pages…" />
        <Command.List>
          <Command.Empty>{`No pages match “${query.trim()}”.`}</Command.Empty>
          {sections.map((section) => (
            <Command.Group key={section.label ?? "home"} heading={section.label}>
              {section.items.map((item) => (
                <Command.Item
                  key={item.href}
                  value={item.href}
                  meta={item.deeper ? <Icon name="chevron-right" size="md" /> : undefined}
                  render={<Link to={item.href} />}
                  onClick={() => onOpenChange(false)}
                >
                  {item.title}
                </Command.Item>
              ))}
            </Command.Group>
          ))}
        </Command.List>
        <Command.Footer />
      </Command.Popup>
    </Command.Root>
  );
}
