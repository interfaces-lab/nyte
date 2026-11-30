const UI_MODULE = "@nyte-ai/ui/";

const requiredParts = {
  "Dialog.Root": ["Dialog.Popup"],
  "AlertDialog.Root": ["AlertDialog.Popup"],
  "Command.Root": ["Command.Popup"],
  "Popover.Root": ["Popover.Popup"],
  "Tabs.Root": ["Tabs.List"],
  "Slider.Root": ["Slider.Control"],
  "Slider.Control": ["Slider.Track"],
  "Slider.Track": ["Slider.Thumb"],
  "Meter.Root": ["Meter.Track"],
  "Meter.Track": ["Meter.Indicator"],
  Menu: ["MenuContent"],
  ContextMenu: ["ContextMenuContent"],
  Select: ["SelectContent"],
  Tooltip: ["TooltipContent"],
  PreviewCard: ["PreviewCardContent"],
};

const titledPopups = {
  "Dialog.Popup": "Dialog.Title",
  "AlertDialog.Popup": "AlertDialog.Title",
};

const NAME_ATTRIBUTES = new Set(["aria-label", "aria-labelledby"]);

const readName = (name) => {
  if (name.type === "JSXIdentifier") return { local: name.name, part: null };

  if (name.type === "JSXMemberExpression" && name.object.type === "JSXIdentifier") {
    return { local: name.object.name, part: name.property.name };
  }

  return null;
};

const childNodes = (node) =>
  Object.entries(node).flatMap(([key, value]) => {
    if (key === "parent" || value === null || typeof value !== "object") return [];

    return (Array.isArray(value) ? value : [value]).filter(
      (item) => item !== null && typeof item === "object" && typeof item.type === "string",
    );
  });

const opensPartSource = (node) =>
  node.type === "JSXSpreadAttribute" ||
  (node.type === "JSXExpressionContainer" &&
    node.parent?.type === "JSXElement" &&
    ["Identifier", "MemberExpression", "CallExpression", "ArrowFunctionExpression"].includes(
      node.expression.type,
    ) &&
    !(
      node.expression.type === "CallExpression" && node.expression.callee.property?.name === "map"
    ));

const completeComposition = {
  meta: {
    docs: { description: "Render every required part of a compound @nyte-ai/ui component." },
  },
  create(context) {
    const components = new Map();

    const resolve = (opening) => {
      const element = readName(opening.name);
      const imported = element && components.get(element.local);

      if (!imported) return null;

      return element.part ? `${imported}.${element.part}` : imported;
    };

    const survey = (root) => {
      const rendered = new Set();
      let open = root.openingElement.attributes.some(opensPartSource);
      const visit = (node) => {
        if (node.type === "JSXElement") {
          const name = resolve(node.openingElement);
          const local = readName(node.openingElement.name)?.local ?? "";

          if (name) rendered.add(name);
          else if (/^[A-Z]/.test(local)) open = true;
        }

        if (opensPartSource(node)) open = true;

        for (const child of childNodes(node)) {
          if (child.type !== "JSXOpeningElement") visit(child);
        }
      };

      for (const child of root.children) visit(child);

      return { rendered, open };
    };

    return {
      ImportDeclaration(node) {
        if (!node.source.value.startsWith(UI_MODULE)) return;

        for (const specifier of node.specifiers) {
          if (specifier.type === "ImportSpecifier") {
            components.set(specifier.local.name, specifier.imported.name);
          }
        }
      },
      JSXElement(node) {
        const component = resolve(node.openingElement);
        const parts = component && requiredParts[component];
        const title = component && titledPopups[component];

        if (!parts && !title) return;
        const { rendered, open } = survey(node);

        if (open) return;
        const missing = (parts ?? []).filter((part) => !rendered.has(part));

        if (missing.length > 0) {
          context.report({
            node: node.openingElement,
            message: `<${component}> needs <${missing.join(">, <")}> inside it to work. Add it, as the component's docs show.`,
          });
        }

        const named = node.openingElement.attributes.some(
          (attribute) =>
            attribute.type === "JSXAttribute" && NAME_ATTRIBUTES.has(attribute.name.name),
        );

        if (title && !named && !rendered.has(title)) {
          context.report({
            node: node.openingElement,
            message: `<${component}> has no accessible name, so a screen reader announces an unnamed dialog. Add <${title}> inside it, or aria-label when the dialog shows no heading.`,
          });
        }
      },
    };
  },
};

export default {
  meta: { name: "nyte-composition" },
  rules: { "complete-composition": completeComposition },
};
