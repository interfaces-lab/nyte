# @nyte-ai/web

TanStack Start application serving Nyte documentation (`nyte.sh`) and the NDS design system reference (`design.nyte.sh`). Documentation describes shipped behavior; experiments belong in `packages/lab`.

## Local development

```sh
pnpm --dir apps/web dev
```

`src/lib/hosts.ts` rewrites the `design.*` host onto `/design` routes. Locally, `design.localhost:<port>` emulates `design.nyte.sh`. Hosts without a `design` subdomain (such as Vercel previews) serve the design site under `/design`.

## Page ordering

Each content directory's `meta.json` controls sidebar order:

- Root `meta.json` lists top-level pages and directories.
- `---Label---` defines a sidebar section heading.
- `...folder` inlines a subdirectory in the order of its own `meta.json`.

The server fails at startup if any page is omitted from `meta.json`.

## Search

`/api/search` handles full-text search across all pages. The site search palette and the MCP `search_docs` tool share the same index, built lazily on the first query. Filter by site with `?tag=docs` or `?tag=design`.

## MCP server

`/mcp` exposes the documentation as a read-only MCP server (`src/lib/docs-mcp.ts`) built on the official MCP SDK, with three tools: `list_docs`, `search_docs`, and `read_doc`. It requires no environment variables, runs in both production and `pnpm --dir apps/web dev`, and supports MCP protocol 2026-07-28 and 2025 versions.

Set `$DOCS` to the dev server URL:

```sh
DOCS=http://localhost:<port>
```

Inspect with MCP Inspector (Streamable HTTP at `$DOCS/mcp`):

```sh
npx @modelcontextprotocol/inspector@latest
```

Or register with Nyte:

```sh
nyte mcp add nyte-docs-local --url "$DOCS/mcp"
```

Raw HTTP requests must include both content types in `Accept` (responses stream as SSE):

```sh
curl -s "$DOCS/mcp" -H 'content-type: application/json' \
  -H 'accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"search_docs","arguments":{"query":"part views"}}}'
```

Returned links use the request origin, so local and preview servers link to themselves. Requests to `design.nyte.sh` return `nyte.sh` links.

## Typecheck

```sh
pnpm exec turbo typecheck --filter=@nyte-ai/web
```

Read [AGENTS.md](AGENTS.md) before making changes.
