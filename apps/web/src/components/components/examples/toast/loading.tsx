import { Button } from "@nyte-ai/ui/button";
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";

export function Component() {
  return (
    <ToastProvider>
      <Button
        variant="outline"
        onClick={() => {
          const id = toast.add({
            type: "loading",
            title: "Uploading attachment…",
            timeout: 0,
          });
          setTimeout(() => toast.close(id), 3000);
        }}
      >
        Trigger Toast
      </Button>
      <ToastStack />
    </ToastProvider>
  );
}
