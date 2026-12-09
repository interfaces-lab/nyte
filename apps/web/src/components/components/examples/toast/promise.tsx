import { Button } from "@nyte-ai/ui/button";
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";

function wait(ms: number) {
  return new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
}

export function Component() {
  return (
    <ToastProvider>
      <Button
        variant="outline"
        onClick={() => {
          void toast.promise(wait(2000), {
            loading: { title: "Saving workspace settings…" },
            success: { title: "Workspace settings saved" },
            error: { title: "Couldn't save workspace settings" },
          });
        }}
      >
        Trigger Toast
      </Button>
      <ToastStack />
    </ToastProvider>
  );
}
