# Web

The docs (`nyte.sh`) and the design system site (`design.nyte.sh`). The root [AGENTS.md](../../AGENTS.md) applies in full.

## Layout

- `design.nyte.sh` maps onto the `/design` routes through `hostRewrite`. Use the router's `Link` for links across the two hosts.
- `src/lib/docs.ts` reads the content collections, on the server only. Reach it from server routes or from the server functions in `src/lib/pages.ts`. Client code takes page data from route loaders and compiled content from `pageContent` in `src/lib/content.ts`.
- `content/design/` holds the component pages, one per public component. A page renders `src/components/components/examples/<page>/<example>.tsx` with `<Example name="<page>/<example>" />` under `##` headings.

## Principles

- Document what ships. Keep proposals and unfinished experiments apart from it.
- Usage guidance, accessibility notes and prop tables live in `packages/ui/src/<entry>.doc.ts`, not in MDX. Internal chat and editor entries get no public page.

## Tests

- Typecheck skips MDX. `pnpm --dir apps/web test` checks the design pages against `meta.json`, the `@nyte-ai/ui` doc files and the MDX component registry; run it after any content change.

## Commands

- Test: `pnpm --dir apps/web test`
- Typecheck: `pnpm --dir apps/web typecheck`
- Run it: `pnpm dev:web`
