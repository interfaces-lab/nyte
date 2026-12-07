import { Button } from "@nyte-ai/ui/button";
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";

export function Component() {
  return (
    <ToastProvider>
      <Button
        variant="outline"
        onClick={() => toast.add({ type: "success", title: "Session settings saved" })}
      >
        Trigger toast
      </Button>
      <ToastStack />
    </ToastProvider>
  );
}
