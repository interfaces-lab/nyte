import type { Node as ProseMirrorNode } from "@tiptap/pm/model";

function anchor(title: string): string {
  return title
    .trim()
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replaceAll(" ", "-");
}

/** Where the heading that `#link` names starts, by the anchors GitHub gives headings. */
export function findHeading(doc: ProseMirrorNode, link: string): number | undefined {
  const seen = new Map<string, number>();
  let wanted: string;
  let found: number | undefined;

  try {
    wanted = decodeURIComponent(link.replace(/^#/u, "")).toLowerCase();
  } catch {
    return undefined;
  }

  doc.descendants((node, position) => {
    if (node.type.name !== "heading") return found === undefined;
    const name = anchor(node.textContent);
    const times = seen.get(name) ?? 0;

    seen.set(name, times + 1);
    if (found === undefined && (times === 0 ? name : `${name}-${String(times)}`) === wanted) {
      found = position;
    }

    return false;
  });

  return found;
}
