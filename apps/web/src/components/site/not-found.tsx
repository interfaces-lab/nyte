import { Link } from "@nyte-ai/ui/link";
import { Link as RouterLink } from "@tanstack/react-router";

/** The page for a URL that matches no page, with a link to the docs. */
export function NotFound() {
  return (
    <main className="mx-auto flex w-site flex-1 flex-col justify-center gap-3 px-(--site-pad) py-24">
      <h1 className="text-2xl font-medium">Page not found</h1>
      <p className="text-muted-foreground">
        This page moved or never existed.{" "}
        <Link render={<RouterLink to="/docs/$" />}>Read the docs</Link>
      </p>
    </main>
  );
}
