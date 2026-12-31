import { Button } from "@nyte-ai/ui/button";
import { ControlScope } from "@nyte-ai/ui/control-scope";
import { Input } from "@nyte-ai/ui/input";

export function Component() {
  return (
    <>
      <Input placeholder="Rounded" aria-label="Rounded field" />
      <Button variant="solid">Rounded</Button>
      <ControlScope shape="pill" size="md">
        <Input placeholder="Pill" aria-label="Pill field" />
        <Button variant="solid">Pill</Button>
      </ControlScope>
    </>
  );
}
