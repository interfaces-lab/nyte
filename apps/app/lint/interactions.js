import { Type } from "typebox";
import { Value } from "typebox/value";

const stringLiteral = Type.Object({ type: Type.Literal("Literal"), value: Type.String() });

const readName = (node) => {
  if (node.type === "Identifier" || node.type === "JSXIdentifier") return node.name;

  if (node.type === "Literal") return node.value;

  return undefined;
};

const attribute = (node, name) =>
  node.attributes.find((item) => item.type === "JSXAttribute" && readName(item.name) === name);

const literal = (node) =>
  node?.type === "JSXExpressionContainer"
    ? literal(node.expression)
    : node?.type === "Literal"
      ? node.value
      : undefined;

const rule = (description, create) => ({ meta: { docs: { description } }, create });

const disabledFlag = (node) =>
  node.type === "UnaryExpression"
    ? disabledFlag(node.argument)
    : /(?:^d|D)isabled$/.test(
        String(readName(node.type === "MemberExpression" ? node.property : node)),
      );

const visibleText = (node) =>
  (Value.Check(stringLiteral, node) && node.value.trim() !== "") ||
  node.type === "TemplateLiteral" ||
  ((node.type === "JSXElement" || node.type === "JSXFragment") &&
    !node.openingElement?.attributes.some(
      (item) =>
        item.type === "JSXSpreadAttribute" &&
        item.argument.arguments?.some((argument) => readName(argument) === "srOnly"),
    ) &&
    node.children.some((child) => child.type === "JSXText" && child.value.trim()));

const onlyStops = (value) => {
  const handler = value?.type === "JSXExpressionContainer" ? value.expression : undefined;
  const body = handler?.type === "ArrowFunctionExpression" ? handler.body : undefined;
  const call =
    body?.type === "BlockStatement" && body.body.length === 1 ? body.body[0].expression : body;

  return (
    call?.type === "CallExpression" &&
    call.callee.type === "MemberExpression" &&
    readName(call.callee.property) === "stopPropagation"
  );
};

const nonControls = new Set(["div", "span", "li", "img", "section", "p"]);

const dragHandles = new Map([
  ["packages/ui/src/slider.tsx", new Set(["control"])],
  ["packages/ui/src/table.tsx", new Set(["resizer"])],
  ["apps/app/src/sidebar/sidebar.tsx", new Set(["handle"])],
  ["apps/app/src/images/markup-stage.tsx", new Set(["svg"])],
  ["apps/app/src/panes/session-screen.stylex.ts", new Set(["sash"])],
  ["apps/app/src/workbench/workbench.stylex.ts", new Set(["sash"])],
  ["apps/app/src/shell/workbench-dock.tsx", new Set(["sash"])],
  ["packages/canvas/src/board/board.stylex.ts", new Set(["stage"])],
]);

const smallWords = new Set([
  "a",
  "an",
  "and",
  "as",
  "at",
  "but",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "via",
  "vs",
  "with",
]);

const lowercaseWord = /^[a-z][a-z'’-]*$/;

const vague = /^(OK|Ok|Confirm|Submit|Yes|No)$/;

const elementName = (node) =>
  node.type === "JSXMemberExpression"
    ? `${elementName(node.object)}.${elementName(node.property)}`
    : readName(node);

const labels = new Set([
  "Button",
  "ButtonLink",
  "SplitButton.Main",
  "Toolbar.Button",
  "Toggle",
  "MenuItem",
  "MenuLinkItem",
  "MenuRadioItem",
  "MenuCheckboxItem",
  "MenuSwitchItem",
  "MenuSubTrigger",
  "ContextMenuItem",
  "ContextMenuLinkItem",
  "ContextMenuRadioItem",
  "ContextMenuCheckboxItem",
  "ContextMenuSubTrigger",
  "Dialog.Close",
]);

const captioned = new Set([
  ...labels,
  "Command.Item",
  "SelectItem",
  "CheckboxField",
  "SwitchField",
]);

export default {
  meta: { name: "nyte-interactions" },
  rules: {
    "no-clickable-non-control": rule("Use a control for a clickable target.", (context) => ({
      JSXOpeningElement(node) {
        const onClick = attribute(node, "onClick");

        if (!nonControls.has(readName(node.name)) || !onClick || onlyStops(onClick.value)) return;

        if (["option", "treeitem"].includes(literal(attribute(node, "role")?.value))) return;
        const element = readName(node.name);
        context.report({
          node,
          message:
            `<${element} onClick> is not a control, so keyboard and screen-reader users cannot ` +
            `reach it. Use Button from @nyte-ai/ui/button for an action, Row.Primary from ` +
            `@nyte-ai/ui/row for a list row, or <a href> for navigation. Keep a clickable ` +
            `<${element}> only as role="option" or role="treeitem" inside a listbox or tree.`,
        });
      },
    })),
    "drag-only-touch-action": rule("Reserve touchAction none for drag handles.", (context) => ({
      Property(node) {
        if (readName(node.key) !== "touchAction" || literal(node.value) !== "none") return;
        const path = context.filename.replaceAll("\\", "/");
        const allowed = [...dragHandles].find(([file]) => path.endsWith(file))?.[1];

        let style;

        for (let parent = node.parent; parent; parent = parent.parent) {
          if (parent.type !== "Property") continue;

          if (allowed?.has(readName(parent.key))) return;
          style ??= readName(parent.key);
        }

        context.report({
          node,
          message:
            `touchAction "none"${style === undefined ? "" : ` on "${style}"`} blocks scrolling ` +
            `and pinch-zoom wherever a finger lands. Use "manipulation" for a control. Register ` +
            `a drag handle in dragHandles in apps/app/lint/interactions.js only if it tracks ` +
            `the pointer itself.`,
        });
      },
    })),
    "restore-popup-focus": rule("Return focus after closing a popup.", (context) => ({
      JSXAttribute(node) {
        if (readName(node.name) !== "finalFocus" || literal(node.value) !== false) return;
        context.report({
          node,
          message:
            `finalFocus={false} on <${elementName(node.parent.name)}> drops focus to the page when ` +
            `the popup closes, so a keyboard user loses their place. Omit finalFocus to return ` +
            `focus to the trigger, or pass a ref to the element that should take it.`,
        });
      },
    })),
    "named-stylex-imports": rule("Use named StyleX imports.", (context) => {
      const namespaces = new Map();

      return {
        ImportDeclaration(node) {
          if (node.source.value !== "@stylexjs/stylex") return;

          for (const specifier of node.specifiers) {
            if (specifier.type !== "ImportNamespaceSpecifier") continue;
            namespaces.set(specifier.local.name, { specifier, used: new Set() });
          }
        },
        MemberExpression(node) {
          if (node.object.type !== "Identifier" || node.computed) return;
          namespaces.get(node.object.name)?.used.add(readName(node.property));
        },
        "Program:exit"() {
          for (const [local, { specifier, used }] of namespaces) {
            const names =
              used.size === 0
                ? "create, props"
                : [...used].sort((first, second) => first.localeCompare(second)).join(", ");

            context.report({
              node: specifier,
              message:
                `import * as ${local} pulls StyleX in as a namespace. Import each operation by ` +
                `name, import { ${names} } from "@stylexjs/stylex", and drop the ${local}. prefix.`,
            });
          }
        },
      };
    }),
    "accessible-pressable": rule(
      "Give native Pressable controls an accessible role or label.",
      (context) => ({
        JSXOpeningElement(node) {
          if (
            readName(node.name) !== "Pressable" ||
            literal(attribute(node, "accessible")?.value) === false ||
            node.attributes.some(
              (item) =>
                item.type === "JSXSpreadAttribute" ||
                ["accessibilityRole", "accessibilityLabel", "role", "aria-label"].includes(
                  readName(item.name),
                ),
            )
          ) {
            return;
          }
          context.report({
            node,
            message:
              "<Pressable> has neither accessibilityRole nor accessibilityLabel, so VoiceOver and " +
              'TalkBack announce it with no name or purpose. Add accessibilityRole="button" for ' +
              'an action or "link" for navigation, and accessibilityLabel when it has no visible ' +
              "text.",
          });
        },
      }),
    ),
    "specific-confirm-label": rule("Name the action in confirmation labels.", (context) => ({
      JSXAttribute(node) {
        const label = literal(node.value);

        if (readName(node.name) !== "label" || typeof label !== "string" || !vague.test(label)) {
          return;
        }

        if (!["Button", "GlassButton"].includes(elementName(node.parent.name))) return;
        context.report({
          node,
          message:
            `"${label}" does not say what happens. Name the action and its target in Title ` +
            `Case, such as "Delete Thread" or "Discard Changes".`,
        });
      },
      JSXText(node) {
        if (!vague.test(node.value.trim())) return;

        if (node.parent?.type !== "JSXElement") return;

        if (!labels.has(elementName(node.parent.openingElement.name))) return;

        const children = node.parent.children.filter(
          (child) => child.type !== "JSXText" || child.value.trim(),
        );

        if (children.length !== 1) return;
        context.report({
          node,
          message:
            `"${node.value.trim()}" does not say what happens. Name the action and its target ` +
            `in Title Case, such as "Delete Thread" or "Discard Changes".`,
        });
      },
    })),
    "no-disabled-caption": rule(
      "Keep disabled controls to their label and shortcut.",
      (context) => ({
        JSXExpressionContainer(node) {
          const { expression, parent } = node;

          if (
            parent?.type === "JSXAttribute" &&
            !["meta", "description"].includes(readName(parent.name))
          ) {
            return;
          }

          const [test, branches] =
            expression.type === "ConditionalExpression"
              ? [expression.test, [expression.consequent, expression.alternate]]
              : expression.type === "LogicalExpression" && expression.operator === "&&"
                ? [expression.left, [expression.right]]
                : [undefined, []];

          const owner = parent?.type === "JSXAttribute" ? parent.parent : parent?.openingElement;

          if (!owner || !captioned.has(elementName(owner.name))) return;

          if (!branches.some(visibleText) || !disabledFlag(test)) return;
          context.report({
            node,
            message:
              `This caption shows only while "${context.sourceCode.getText(test)}" holds, but a ` +
              `disabled control shows its label and shortcut only. Drop the caption, and pass ` +
              `disabledReason to Button only when the reason it is disabled is not obvious.`,
          });
        },
      }),
    ),
    "title-case-control-label": rule("Use Title Case for visible control labels.", (context) => ({
      JSXElement(node) {
        if (!labels.has(elementName(node.openingElement.name))) return;

        const children = node.children.filter(
          (child) => child.type !== "JSXText" || child.value.trim(),
        );

        if (children.length !== 1 || children[0].type !== "JSXText") return;
        const text = children[0].value.trim();

        if (["Aa", "ab"].includes(text)) return;

        if (!/^[A-Za-z][A-Za-z '’-]{1,40}$/.test(text)) return;

        if (
          text
            .split(/\s+/)
            .every(
              (word, index) => (index > 0 && smallWords.has(word)) || !lowercaseWord.test(word),
            )
        ) {
          return;
        }

        const titled = text
          .split(" ")
          .map((word, index) =>
            (index > 0 && smallWords.has(word)) || !lowercaseWord.test(word)
              ? word
              : word.charAt(0).toUpperCase() + word.slice(1),
          )
          .join(" ");

        context.report({
          node: children[0],
          message:
            `"${text}" on <${elementName(node.openingElement.name)}> is not Title Case. Write ` +
            `"${titled}": button and menu labels capitalize every word except short ones such ` +
            `as a, of, and to after the first.`,
        });
      },
    })),
  },
};
