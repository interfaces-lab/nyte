import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";

export function Component() {
  return (
    <Button
      variant="outline"
      onClick={() => toast.add({ type: "warning", title: "Context limit almost reached" })}
    >
      Trigger Toast
    </Button>
  );
}
