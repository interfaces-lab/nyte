const exact = new Map([
  ["/cloud", "/design"],
  ["/docs/components", "/design"],
  ["/docs/components/introduction", "/design"],
  ["/docs/components/components", "/design"],
  ["/design/components", "/design"],
  ["/design/alert-dialog", "/design/dialog"],
  ["/docs/cli/print-mode", "/docs/cli"],
  ["/docs/configure/trust", "/docs/configure/context-files"],
  ["/docs/desktop", "/docs"],
  ["/docs/desktop/files", "/docs/desktop/editor"],
  ["/docs/build/desktop", "/docs"],
]);

const oldHostApiDocs = /^\/docs\/(?:composition|sdk|build|host|reference)(?:\/.*)?$/;
const oldHostDocs =
  /^\/docs\/(?:plugins|environment-variables|configure\/(?:settings|permissions|mcp-servers))(?:\/.*)?$/;

const movedReference =
  /^\/(?:cloud|docs\/components)\/(?:foundations|components)\/([a-z0-9-]+)\/?$/;

export function retiredPathTarget(pathname: string): string | undefined {
  const trimmed = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
  const direct = exact.get(trimmed);
  if (direct) return direct;
  if (oldHostApiDocs.test(trimmed)) return "/docs/cli";
  if (oldHostDocs.test(trimmed)) return "/docs";
  const [, name] = movedReference.exec(trimmed) ?? [];
  if (!name) return undefined;
  const moved = `/design/${name}`;
  return exact.get(moved) ?? moved;
}
