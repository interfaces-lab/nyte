import { Kbd } from "@nyte-ai/ui/kbd";

export function Component() {
  return (
    <>
      <Kbd keys={["⌘", "K"]} />
      <Kbd keys={["⇧", "⌘", "D"]} />
      <Kbd keys={["⌘", "N"]} variant="plain" />
    </>
  );
}
