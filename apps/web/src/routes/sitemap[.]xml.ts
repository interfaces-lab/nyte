import { createFileRoute } from "@tanstack/react-router";
import { fixed } from "~/lib/cache";
import { allDesignPages, allDocs, allLegalPages } from "~/lib/docs";
import { designPublicUrl } from "~/lib/hosts";
import { siteUrl } from "~/lib/shared";

/** The sitemap: the landing page, every docs and legal page, and every design page at its public design.nyte.sh URL. */
export const Route = createFileRoute("/sitemap.xml")({
  server: {
    handlers: {
      GET: () => {
        const urls = [
          siteUrl,
          ...[...allDocs(), ...allLegalPages()].map((page) => `${siteUrl}${page.url}`),
          ...allDesignPages().map((page) => designPublicUrl(page.url)),
        ];
        const body = [
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
          ...urls.map((url) => `<url><loc>${url}</loc></url>`),
          "</urlset>",
        ].join("\n");
        return new Response(body, { headers: { ...fixed, "Content-Type": "application/xml" } });
      },
    },
  },
});
