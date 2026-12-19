import { Button } from "@nyte-ai/ui/button";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { Suspense, lazy, useState } from "react";
import type { ComponentProps, Dispatch, SetStateAction } from "react";
import { useNav } from "~/lib/pages";

const LoadedSearchDialog = lazy(() =>
  import("./search-dialog").then((module) => ({ default: module.SearchDialog })),
);

/** Toggles search with Command-K or Control-K while the calling component is mounted. */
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

/** The search palette from `search-dialog.tsx`. Its code loads the first time it opens. */
export function SearchDialog(props: ComponentProps<typeof LoadedSearchDialog>) {
  const [opened, setOpened] = useState(false);

  if (props.open && !opened) setOpened(true);

  return opened ? (
    <Suspense>
      <LoadedSearchDialog {...props} />
    </Suspense>
  ) : null;
}

/**
 * The search button in the site bar and the palette it opens. Before the user
 * types, the palette lists the docs pages.
 */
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
