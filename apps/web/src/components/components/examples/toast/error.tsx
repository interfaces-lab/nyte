import { Button } from "@nyte-ai/ui/button";
import { toast } from "@nyte-ai/ui/toast";

export function Component() {
  return (
    <Button
      variant="outline"
      onClick={() =>
        toast.add({
          type: "error",
          title: "Couldn't confirm the save",
          description:
            "The request timed out. Check whether your changes were saved before saving again.",
        })
      }
    >
      Trigger Toast
    </Button>
  );
}
