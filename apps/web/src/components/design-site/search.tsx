import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { designNav } from "~/lib/docs";

const entries = designNav.map((section) => ({
  label: section.label,
  items: section.items.map((item) => ({
    href: item.href,
    deeper: item.overview === true,
    title: section.label ? item.title : "Introduction",
    terms: [item.title, section.label ?? "Introduction"].join(" ").toLowerCase(),
  })),
}));

function matches(query: string) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);

  return entries.flatMap((section) => {
    const items = section.items.filter((item) => words.every((word) => item.terms.includes(word)));

    return items.length > 0 ? [{ ...section, items }] : [];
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
  const sections = matches(query);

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
