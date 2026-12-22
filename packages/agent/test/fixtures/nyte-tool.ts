export async function callNyteTool(
  server: { readonly url: string; readonly authorization: string },
  name: string,
  input: unknown,
  meta?: Record<string, unknown>,
): Promise<string> {
  const response = await fetch(server.url, {
    method: "POST",
    headers: {
      authorization: server.authorization,
      accept: "application/json, text/event-stream",
      "content-type": "application/json",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name, arguments: input, _meta: meta },
    }),
  });
  const [, answer = ""] = /^data: (.*)$/mu.exec(await response.text()) ?? [];
  const { result }: { result: { content: { text: string }[] } } = JSON.parse(answer);

  return result.content.map((part) => part.text).join("\n");
}
