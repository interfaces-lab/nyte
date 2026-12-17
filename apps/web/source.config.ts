import { textmateCodeThemes } from "@nyte-ai/ui/code-themes";
import { defineConfig } from "fumadocs-mdx/config";
import { rehypeCodeDefaultOptions } from "fumadocs-core/mdx-plugins";
import { model, modelId } from "./src/lib/shared";

interface MarkdownNode {
  type: string;
  value?: string;
  name?: string;
  attributes?: { name?: string; value?: unknown }[];
  children?: MarkdownNode[];
}

function fillModel(node: MarkdownNode) {
  if ((node.type === "code" || node.type === "inlineCode") && node.value !== undefined) {
    node.value = node.value.replaceAll("{{model}}", model).replaceAll("{{modelId}}", modelId);
  }
  for (const child of node.children ?? []) fillModel(child);
}

const remarkModel = () => fillModel;

function exampleNames(node: MarkdownNode): string[] {
  const own =
    node.type === "mdxJsxFlowElement" && node.name === "Example"
      ? (node.attributes ?? []).flatMap(({ name, value }) =>
          name === "name" && typeof value === "string" ? [value] : [],
        )
      : [];

  return [...own, ...(node.children ?? []).flatMap(exampleNames)];
}

const remarkExamples = () => (tree: MarkdownNode, file: { data: Record<string, unknown> }) => {
  const names = exampleNames(tree);

  if (names.length > 0) file.data.examples = names;
};

/**
 * Setting `mdxOptions` on a collection would drop the default plugin set;
 * setting it here merges with the `fumadocs` preset instead, so `remarkGfm`,
 * `rehypeCode`, and the rest stay in place.
 */
export default defineConfig({
  mdxOptions: {
    remarkPlugins: (plugins) => [remarkModel, remarkExamples, ...plugins],
    valueToExport: ["examples"],
    remarkStructureOptions: { filterElement: () => false },
    remarkCodeTabOptions: false,
    remarkNpmOptions: false,
    rehypeCodeOptions: {
      ...rehypeCodeDefaultOptions,
      themes: textmateCodeThemes,
      defaultColor: false,
    },
  },
});
