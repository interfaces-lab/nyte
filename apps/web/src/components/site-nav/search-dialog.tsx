import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { Site } from "~/lib/content";
import type { NavSection } from "~/lib/docs";
import { splitHref } from "~/lib/href";

interface Hit {
  id: string;
  type: "page" | "heading" | "text";
  content: string;
  url: string;
}

type Results = { opening: number; query: string } & ({ hits: Hit[] } | { failed: true });

/**
 * The search palette. Before the user types, it lists the pages of
 * `sections`. Once they type, it shows full-text results from `/api/search`,
 * from the docs and design pages or only from `site` when it is set.
 */
export function SearchDialog({
  open,
  onOpenChange,
  sections,
  site,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  sections: readonly NavSection[];
  site?: Site;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Results>();
  const [opening, setOpening] = useState({ open, count: 0 });
  const pending = useRef<AbortController>(null);
  const input = useRef<HTMLInputElement>(null);

  if (opening.open !== open) {
    setOpening({ open, count: open ? opening.count + 1 : opening.count });
    if (open) setQuery("");
  }

  const trimmed = query.trim();
  const current =
    results?.opening === opening.count && results.query === trimmed ? results : undefined;
  const hits = current && "hits" in current ? current.hits : [];
  const close = () => onOpenChange(false);

  useMountEffect(() => () => pending.current?.abort());

  const search = (value: string) => {
    setQuery(value);
    pending.current?.abort();
    const next = value.trim();
    if (next === "") return;
    const controller = new AbortController();
    const shown = opening.count;
    const params = new URLSearchParams(site ? { query: next, tag: site } : { query: next });
    const timer = setTimeout(() => {
      void fetch(`/api/search?${params}`, { signal: controller.signal })
        .then((response) =>
          response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)),
        )
        .then(
          (hits: Hit[]) => setResults({ opening: shown, query: next, hits }),
          () => {
            if (!controller.signal.aborted) {
              setResults({ opening: shown, query: next, failed: true });
            }
          },
        );
    }, 89);
    controller.signal.addEventListener("abort", () => clearTimeout(timer));
    pending.current = controller;
  };

  return (
    <Command.Root open={open} onOpenChange={onOpenChange}>
      <Command.Popup
        title="Search"
        initialFocus={input}
        items={
          trimmed === ""
            ? sections.flatMap((section) => section.items.map((item) => item.href))
            : hits.map((hit) => hit.id)
        }
        value={query}
        onValueChange={search}
      >
        <Command.Input ref={input} aria-label="Search" placeholder="Search…" />
        <Command.List>
          <Command.Empty>
            {current === undefined
              ? `Searching for “${trimmed}”…`
              : "failed" in current
                ? "Search couldn’t load. Check your connection, then search again."
                : `No results for “${trimmed}”.`}
          </Command.Empty>
          {trimmed === ""
            ? sections.map((section) => (
                <Command.Group key={section.items[0].href} heading={section.label}>
                  {section.items.map((item) => (
                    <Command.Item
                      key={item.href}
                      value={item.href}
                      render={<Link {...splitHref(item.href)} />}
                      onClick={close}
                    >
                      {item.title}
                    </Command.Item>
                  ))}
                </Command.Group>
              ))
            : hits.map((hit) => (
                <Command.Item
                  key={hit.id}
                  value={hit.id}
                  leading={<Icon name={hit.type === "page" ? "file-text" : "chevron-right"} />}
                  render={<Link {...splitHref(hit.url)} />}
                  onClick={close}
                >
                  {hit.content}
                </Command.Item>
              ))}
        </Command.List>
        <Command.Footer />
      </Command.Popup>
    </Command.Root>
  );
}
