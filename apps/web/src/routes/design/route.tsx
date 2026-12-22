import { Outlet, createFileRoute } from "@tanstack/react-router";
import { DesignShell } from "~/components/design-site/shell";
import { designName } from "~/lib/shared";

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
