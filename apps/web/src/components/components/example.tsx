import { Collapsible } from "@nyte-ai/ui/collapsible";
import { IconSwap } from "@nyte-ai/ui/icon";
import { useMountEffect } from "@nyte-ai/ui/use-mount-effect";
import { focus } from "@nyte-ai/ui/styles/a11y.stylex";
import { radius, space } from "@nyte-ai/ui/styles/schema.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { ComponentType } from "react";

interface ExampleSource {
  code: string;
  html: string;
}

const demos = import.meta.glob<ComponentType>("./examples/*/*.tsx", {
  eager: true,
  import: "Component",
});

const sources = import.meta.glob<ExampleSource>("./examples/*/*.tsx", {
  eager: true,
  import: "default",
  query: "?example",
});

/** A demo from `examples/<name>.tsx` above its own source. */
export function Example({
  name,
  align = "center",
}: {
  name: string;
  align?: "center" | "start" | "stretch";
}) {
  const path = `./examples/${name}.tsx`;
  const Demo = demos[path];
  const source = sources[path];

  const [open, setOpen] = useState(false);

  if (!Demo || !source) throw new Error(`No example at ${path}`);

  return (
    <figure className="design-example">
      <div {...props(styles.canvas)} className="design-example-preview" data-align={align}>
        <Demo />
      </div>
      <Collapsible.Root open={open} onOpenChange={setOpen} xstyle={styles.code}>
        <div className="design-example-bar">
          <Collapsible.Trigger variant="plain" xstyle={[styles.toggle, focus.ringInset]}>
            <Collapsible.Chevron />
            {open ? "Hide code" : "Show code"}
          </Collapsible.Trigger>
          <CopyButton text={source.code} />
        </div>
        <Collapsible.Panel>
          <pre
            className="design-example-source"
            dangerouslySetInnerHTML={{ __html: source.html }}
          />
        </Collapsible.Panel>
      </Collapsible.Root>
    </figure>
  );
}

function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const reset = useRef<ReturnType<typeof setTimeout>>(undefined);

  useMountEffect(() => () => clearTimeout(reset.current));

  const copy = async () => {
    clearTimeout(reset.current);
    await navigator.clipboard.writeText(text);
    setCopied(true);
    reset.current = setTimeout(() => setCopied(false), 1300);
  };

  return (
    <button
      type="button"
      className="design-example-copy"
      aria-label={copied ? "Copied" : "Copy code"}
      onClick={() => void copy()}
    >
      <IconSwap name={copied ? "checkmark" : "copy"} size="sm" />
    </button>
  );
}

const styles = create({
  canvas: {
    color: role.contentPrimary,
    fontSize: type.fontBase,
    lineHeight: type.leadingBase,
  },
  code: {
    overflow: "hidden",
    borderRadius: `calc(${radius.card} - ${space.s1})`,
    backgroundColor: role.bgBase,
    boxShadow: `0 0 0 1px ${role.strokeQuaternary}`,
  },
  toggle: {
    display: "flex",
    flexGrow: 1,
    gap: space.s2,
    alignItems: "center",
    alignSelf: "stretch",
    paddingInlineStart: space.s4,
    paddingInlineEnd: space.s2,
    borderRadius: radius.control,
    color: { default: role.contentSecondary, ":hover": role.contentPrimary },
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    cursor: "pointer",
    userSelect: "none",
  },
});
