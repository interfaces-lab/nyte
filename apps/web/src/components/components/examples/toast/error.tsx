import { Button } from "@nyte-ai/ui/button";
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";

export function Component() {
  return (
    <ToastProvider>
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
        Trigger toast
      </Button>
      <ToastStack />
    </ToastProvider>
  );
}
