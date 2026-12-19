import { Outlet, createFileRoute } from "@tanstack/react-router";
import { DesignShell } from "~/components/design-site/shell";
import { designName } from "~/lib/shared";

/** The design site layout. It wraps every `/design` page in the design shell and names the site in the page head. */
export const Route = createFileRoute("/design")({
  head: () => ({
    meta: [
      { title: designName },
      { name: "application-name", content: designName },
      { property: "og:site_name", content: designName },
    ],
  }),
  component: DesignLayout,
});

function DesignLayout() {
  return (
    <DesignShell>
      <Outlet />
    </DesignShell>
  );
}
