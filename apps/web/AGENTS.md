# Web

- Keep shipped behaviour distinct from proposals.
- design.nyte.sh is the `/design` routes behind the host rewrite (`hostRewrite`). Keep cross-host links on the router's `Link`.

## Component docs (`content/design/`)

- Typecheck skips MDX. `pnpm --dir apps/web test` checks the design pages against their `meta.json`, the `@nyte-ai/ui` subpaths and the MDX component registry.
- A component page shows `src/components/components/examples/<page>/<example>.tsx` as `<Example name="<page>/<example>" />` under a `##` heading.
- For a `## Props` section, read names, defaults and union members from the subpath's `nyte-source` file. List every member of every exported union, and leave out Base UI's own props.
