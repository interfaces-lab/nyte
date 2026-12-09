import { Kbd } from "@nyte-ai/ui/kbd";

export function Component() {
  return (
    <>
      <Kbd keys={["K"]} variant="keycap" size="sm" />
      <Kbd keys={["K"]} variant="keycap" size="md" />
      <Kbd keys={["⌘", "K"]} size="sm" />
      <Kbd keys={["⌘", "K"]} size="md" />
    </>
  );
}
