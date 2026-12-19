import { createFileRoute } from "@tanstack/react-router";
import { fixed } from "~/lib/cache";
import { findPage } from "~/lib/docs";
import type { DocPage } from "~/lib/docs";
import { appName, designRoute } from "~/lib/shared";

/** A page's Open Graph image at `/og/<path>/image.png`. Design pages get the design site's cards and docs pages a plain title card. */
export const Route = createFileRoute("/og/$")({
  server: {
    handlers: {
      GET: async ({ params }) => {
        const splat = params._splat ?? "";

        const page = splat.endsWith("/image.png")
          ? findPage(`/${splat.slice(0, -"/image.png".length)}`)
          : undefined;

        if (!page) {
          return new Response(
            "Page image not found. Find a page path in /llms.txt, then request /og/<path>/image.png (for example, /og/docs/image.png).",
            { status: 404 },
          );
        }

        const [{ ImageResponse }, { LandingCard, PageCard, cardFonts, cardSize }] =
          await Promise.all([import("takumi-js/response"), import("./-design-card")]);

        if (page.url === designRoute) {
          return new ImageResponse(<LandingCard page={page} />, {
            ...cardSize,
            fonts: cardFonts(),
            headers: fixed,
          });
        }

        if (page.url.startsWith(`${designRoute}/`)) {
          return new ImageResponse(<PageCard page={page} />, {
            ...cardSize,
            fonts: cardFonts(),
            headers: fixed,
          });
        }

        return new ImageResponse(<DocsCard page={page} />, { ...cardSize, headers: fixed });
      },
    },
  },
});

function DocsCard({ page }: { page: DocPage }) {
  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        width: "100%",
        height: "100%",
        padding: 80,
        background: "#0e0e10",
        color: "#f5f5f4",
      }}
    >
      <div style={{ fontSize: 32, color: "#a1a1aa" }}>{appName}</div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontSize: 72, letterSpacing: "-0.03em" }}>{page.title}</div>
        {page.description ? (
          <div style={{ fontSize: 32, color: "#a1a1aa" }}>{page.description}</div>
        ) : null}
      </div>
    </div>
  );
}
