import { webUrl } from "./browser-contract.ts";

export const PREVIEW_SCHEME = "nyte-file";

export interface PreviewFile {
  readonly folder: string;
  readonly path: string;
}

export function previewUrl({ folder, path }: PreviewFile): string {
  const host = new TextEncoder().encode(folder).toHex();

  return `${PREVIEW_SCHEME}://${host}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

export function previewFile(url: string): PreviewFile | undefined {
  const parsed = URL.parse(url);

  if (parsed?.protocol !== `${PREVIEW_SCHEME}:`) return undefined;

  try {
    const path = decodeURIComponent(parsed.pathname.slice(1));

    return {
      folder: new TextDecoder().decode(Uint8Array.fromHex(parsed.host)),
      path: path === "" || path.endsWith("/") ? `${path}index.html` : path,
    };
  } catch {
    return undefined;
  }
}

/** The file a preview address shows, when it is an HTML page a system browser can open. */
export function previewPage(url: string): PreviewFile | undefined {
  const file = previewFile(url);

  return file !== undefined && /\.html?$/iu.test(file.path) ? file : undefined;
}

export function pageUrl(input: string): string | undefined {
  return webUrl(input) ?? (previewFile(input) === undefined ? undefined : input);
}

export function mayLoad(target: string, from: string): boolean {
  if (webUrl(target) !== undefined) return true;
  const folder = previewFile(target)?.folder;

  return folder !== undefined && folder === previewFile(from)?.folder;
}
