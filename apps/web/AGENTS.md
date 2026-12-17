# Web

- Keep shipped behaviour distinct from proposals.
- design.nyte.sh is the `/design` routes behind the host rewrite (`hostRewrite`). Keep cross-host links on the router's `Link`.
- `src/lib/docs.ts` reads the content collections and runs on the server only. Reach it from server routes and from the server functions in `src/lib/pages.ts`. Client code gets page data from route loaders and a page's compiled content from `pageContent` in `src/lib/content.ts`.

## Component docs (`content/design/`)

- One page per component subpath in `packages/ui/package.json`, under `content/design/components/` (or `editor/` for `./editor/*`), registered in that folder's `meta.json`. Skip styles, assets, helpers, and engine wrappers (`diffs`, `trees`, `highlights`, `words`, `worker-pool`, `code-themes`).
- Read names, props, defaults, and union members from each subpath's `nyte-source` file in `packages/ui/src`. List every member of every exported union; omit Base UI's own prop tables.
- A component page is frontmatter (`title`, one-line `description`) and one `##` section per demo, each holding `<Example name="<component>/<demo>" />`. The demo is `src/components/components/examples/<component>/<demo>.tsx`, which exports `Component`. Add a `## Props` table only for types the demos don't show, as `chart` and `table` do. No body prose, standalone import section, `## Usage`, or `## Accessibility`.
- Use only the MDX components in `src/components/mdx.tsx` (every page) and `src/components/design-site/mdx.tsx` (design pages). `pnpm --dir apps/web typecheck` skips MDX, so check component names, example names and prop unions against `packages/ui/src` by hand.
