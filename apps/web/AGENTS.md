# Web

- Keep shipped behavior separate from proposals and unfinished experiments.
- `design.nyte.sh` maps onto `/design` routes via `hostRewrite`. Use the router `Link` component for cross-host links.
- `src/lib/docs.ts` reads content collections on the server only. Access it from server routes or server functions in `src/lib/pages.ts`. Client code reads page data from route loaders and compiled content from `pageContent` in `src/lib/content.ts`.

## Component docs (`content/design/`)

- Typecheck skips MDX files. Run `pnpm --dir apps/web test` to validate design pages against `meta.json`, `@nyte-ai/ui` doc files, and the MDX component registry.
- Component pages render `src/components/components/examples/<page>/<example>.tsx` via `<Example name="<page>/<example>" />` under `##` headings.
- Usage guidance, accessibility notes, and prop tables live in `packages/ui/src/<entry>.doc.ts`, not in MDX. Internal chat and editor entries do not get public pages.
