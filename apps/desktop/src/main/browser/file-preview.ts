import { previewFile } from "../../shared/file-preview.ts";
import { CREDENTIAL_HEADER } from "../local-proxy.ts";
import type { LocalProxyHandle } from "../local-proxy.ts";

export async function servePreview(
  proxy: Pick<LocalProxyHandle, "origin" | "token"> | undefined,
  asked: Request,
): Promise<Response> {
  const file = previewFile(asked.url);

  if (
    proxy === undefined ||
    file === undefined ||
    file.path.split(/[/\\]/u).some((part) => part.startsWith("."))
  ) {
    return new Response("Hidden files don't open in the browser.", { status: 403 });
  }

  const query = new URLSearchParams({ ...file });
  const answer = await fetch(`${proxy.origin}/api/files?${query.toString()}`, {
    headers: { [CREDENTIAL_HEADER]: proxy.token, range: asked.headers.get("range") ?? "" },
    signal: asked.signal,
  });
  const headers = new Headers(answer.headers);

  headers.delete("content-disposition");
  headers.delete("content-security-policy");
  headers.set("cache-control", "no-store");

  return new Response(answer.body, { status: answer.status, headers });
}
