# Web

- Keep shipped behaviour distinct from proposals.
- design.nyte.sh is the `/design` routes behind the host rewrite (`hostRewrite`). Keep cross-host links on the router's `Link`.

## Component docs (`content/design/`)

- One page per component subpath in `packages/ui/package.json`, under `content/design/components/` (or `editor/` for `./editor/*`), registered in that folder's `meta.json`. Skip styles, assets, helpers, and engine wrappers (`diffs`, `trees`, `highlights`, `words`, `worker-pool`, `code-themes`).
- Read names, props, defaults, and union members from each subpath's `nyte-source` file in `packages/ui/src`. List every member of every exported union; omit Base UI's own prop tables.
- Keep component pages to frontmatter (`title`, one-line `description`), `## Anatomy` (multi-part only), `## Examples` (`<Preview>` for demos in `src/components/components/mdx.tsx`), and `## Props`. No body prose, standalone import section, `## Usage`, or `## Accessibility`.
- Use only MDX components registered in `src/components/mdx.tsx`. `pnpm --dir apps/web typecheck` skips MDX, so verify imported names and prop unions against `packages/ui/src` by hand.
