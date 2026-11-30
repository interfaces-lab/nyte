import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { CANVAS_HOST, RENDERER_HOST } from "./renderer-scheme.ts";

export function rendererContentSecurityPolicy(input: {
  readonly developmentOrigin: string | undefined;
  readonly canvasOrigin: string;
  readonly mediaOrigin: string;
}): string {
  const development = input.developmentOrigin;
  const evaluation = development === undefined ? "" : " 'unsafe-eval'";
  const socket = development === undefined ? "" : ` ${development.replace(/^http/u, "ws")}`;

  return [
    "default-src 'self'",
    `script-src 'self' 'wasm-unsafe-eval'${evaluation}`,
    `connect-src 'self' http://127.0.0.1:*${socket}`,
    "img-src 'self' data: blob: https://avatars.githubusercontent.com",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self' data:",
    `media-src 'self' blob: ${input.mediaOrigin}`,
    "worker-src 'self' blob:",
    `frame-src 'self' ${input.canvasOrigin}`,
    "form-action 'self'",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'",
  ].join("; ");
}

export function shellContentSecurityPolicy(input: { readonly frameAncestor: string }): string {
  return [
    "default-src 'none'",
    "script-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "img-src data: blob:",
    "font-src 'self'",
    "connect-src 'none'",
    `frame-ancestors ${input.frameAncestor}`,
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

type RendererFile =
  | {
      readonly kind: "file";
      readonly host: typeof RENDERER_HOST | typeof CANVAS_HOST;
      readonly path: string;
      readonly html: boolean;
    }
  | { readonly kind: "refused"; readonly status: 400 | 403 | 404 };

export function resolveRendererFile(
  roots: Readonly<
    Record<typeof RENDERER_HOST, string | undefined> & Record<typeof CANVAS_HOST, string>
  >,
  requestUrl: string,
): RendererFile {
  const url = new URL(requestUrl);

  const host =
    url.host === RENDERER_HOST ? RENDERER_HOST : url.host === CANVAS_HOST ? CANVAS_HOST : undefined;

  const root = host === undefined ? undefined : roots[host];

  if (host === undefined || root === undefined) return { kind: "refused", status: 404 };
  let pathname: string;

  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return { kind: "refused", status: 400 };
  }

  const board = host === CANVAS_HOST && pathname.startsWith("/board/");
  const base = board ? join(root, "..", "board") : root;
  const rest = board ? pathname.slice("/board".length) : pathname;

  if (board ? rest === "/board.html" : rest === "/" || rest === "/index.html") {
    return {
      kind: "file",
      host,
      path: join(base, board ? "board.html" : "index.html"),
      html: true,
    };
  }

  const folder = /^\/(assets|libraries)\//u.exec(rest)?.[1];

  if (folder === undefined || (folder === "libraries" && (host !== CANVAS_HOST || board))) {
    return { kind: "refused", status: 404 };
  }
  const assets = join(base, folder);
  const target = resolve(assets, `.${rest.slice(folder.length + 1)}`);
  const inside = relative(assets, target);

  if (inside === "" || inside.split(sep)[0] === ".." || isAbsolute(inside)) {
    return { kind: "refused", status: 403 };
  }

  return { kind: "file", host, path: target, html: false };
}
