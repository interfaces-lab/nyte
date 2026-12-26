import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection } from "@tiptap/pm/state";
import type { EditorState, Transaction } from "@tiptap/pm/state";

const ORIGINS = ["origin", "inlineOrigin"] as const;

function detached(node: ProseMirrorNode): ProseMirrorNode {
  if (node.isText) return node;
  const attrs = { ...node.attrs };

  for (const name of ORIGINS) if (name in attrs) attrs[name] = null;
  const children: ProseMirrorNode[] = [];

  node.forEach((child) => children.push(detached(child)));

  return node.type.create(attrs, children, node.marks);
}

/**
 * Turns the document into `next` by replacing only what differs, so the caret stays in its text and
 * the undo history holds. Where a block came from in the source is no difference: that moves with
 * every line added above it.
 */
export function reloadTransaction(state: EditorState, next: ProseMirrorNode): Transaction {
  const was = detached(state.doc);
  const now = detached(next);
  const transaction = state.tr.setMeta("addToHistory", false);
  const start = was.content.findDiffStart(now.content);
  const end = was.content.findDiffEnd(now.content);

  if (start !== null && end !== null) {
    const overlap = Math.max(0, start - Math.min(end.a, end.b));

    transaction.replace(start, end.a + overlap, next.slice(start, end.b + overlap));
  }
  if (!detached(transaction.doc).eq(now)) {
    const { from } = transaction.selection;

    transaction.replaceWith(0, transaction.doc.content.size, next.content);
    transaction.setSelection(
      Selection.near(transaction.doc.resolve(Math.min(from, transaction.doc.content.size))),
    );
  }

  transaction.doc.descendants((node, position) => {
    const source = next.nodeAt(position);

    for (const name of ORIGINS) {
      if (name in node.attrs && node.attrs[name] !== source?.attrs[name]) {
        transaction.setNodeAttribute(position, name, source?.attrs[name] ?? null);
      }
    }
  });

  return transaction;
}
