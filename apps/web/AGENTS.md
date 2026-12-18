# Web

- Keep shipped behaviour distinct from proposals.
- design.nyte.sh is the `/design` routes behind the host rewrite (`hostRewrite`). Keep cross-host links on the router's `Link`.
- `src/lib/docs.ts` reads the content collections and runs on the server only. Reach it from server routes and from the server functions in `src/lib/pages.ts`. Client code gets page data from route loaders and a page's compiled content from `pageContent` in `src/lib/content.ts`.

## Component docs (`content/design/`)

- Typecheck skips MDX. `pnpm --dir apps/web test` checks the design pages against their `meta.json`, the `@nyte-ai/ui` doc files and the MDX component registry.
- A component page shows `src/components/components/examples/<page>/<example>.tsx` as `<Example name="<page>/<example>" />` under a `##` heading.
- A page's usage, accessibility and props come from the doc file of each `@nyte-ai/ui` entry it shows, `packages/ui/src/<entry>.doc.ts`, rendered below the examples and appended to the page's Markdown. Write guidance and props there, not in the MDX. Internal entries, Nyte's chat and editor parts, get no page.
