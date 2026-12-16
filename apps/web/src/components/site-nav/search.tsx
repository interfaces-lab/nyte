import { Button } from "@nyte-ai/ui/button";
import { Command } from "@nyte-ai/ui/command";
import { Icon } from "@nyte-ai/ui/icon";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { Link } from "@tanstack/react-router";
import { useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { Site } from "~/lib/content";
import type { NavSection } from "~/lib/docs";
import { splitHref } from "~/lib/href";
import { useNav } from "~/lib/pages";

interface Hit {
  id: string;
  type: "page" | "heading" | "text";
  content: string;
  url: string;
}

type Results = { query: string; hits: Hit[] } | { query: string; failed: true };

export function useSearchShortcut(setOpen: Dispatch<SetStateAction<boolean>>) {
  useMountEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });
}

/**
 * The search palette. Before the user types it lists the pages of
 * `sections`; then it shows full-text results from /api/search, from every
 * site or only from `site`.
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
  const pending = useRef<AbortController>(null);
  const trimmed = query.trim();
  const current = results?.query === trimmed ? results : undefined;
  const hits = current && "hits" in current ? current.hits : [];
  const close = () => onOpenChange(false);

  useMountEffect(() => () => pending.current?.abort());

  const search = (value: string) => {
    setQuery(value);
    pending.current?.abort();
    const next = value.trim();
    if (next === "") return;
    const controller = new AbortController();
    const params = new URLSearchParams(site ? { query: next, tag: site } : { query: next });
    const timer = setTimeout(() => {
      void fetch(`/api/search?${params}`, { signal: controller.signal })
        .then((response) =>
          response.ok ? response.json() : Promise.reject(new Error(`HTTP ${response.status}`)),
        )
        .then(
          (hits: Hit[]) => setResults({ query: next, hits }),
          () => {
            if (!controller.signal.aborted) setResults({ query: next, failed: true });
          },
        );
    }, 89);
    controller.signal.addEventListener("abort", () => clearTimeout(timer));
    pending.current = controller;
  };

  return (
    <Command.Root
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) search("");
      }}
    >
      <Command.Popup
        title="Search"
        items={
          trimmed === ""
            ? sections.flatMap((section) => section.items.map((item) => item.href))
            : hits.map((hit) => hit.id)
        }
        value={query}
        onValueChange={search}
      >
        <Command.Input aria-label="Search" placeholder="Search…" />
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

export function SiteSearch() {
  const [open, setOpen] = useState(false);

  useSearchShortcut(setOpen);

  return (
    <>
      <Button
        variant="outline"
        size="lg"
        pill
        className="h-(--site-nav-control) max-lg:hidden"
        onClick={() => setOpen(true)}
      >
        Search
      </Button>
      <Button
        variant="outline"
        size="lg"
        iconOnly
        pill
        icon="search"
        className="hidden size-(--site-nav-control) max-lg:inline-flex"
        onClick={() => setOpen(true)}
        aria-label="Search"
      />
      <SearchDialog open={open} onOpenChange={setOpen} sections={useNav().docs} />
    </>
  );
}
