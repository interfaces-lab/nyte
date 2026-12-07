import { Button } from "@nyte-ai/ui/button";
import { ToastProvider, ToastStack, toast } from "@nyte-ai/ui/toast";

export function Component() {
  return (
    <ToastProvider>
      <Button
        variant="outline"
        onClick={() =>
          toast.add({
            type: "success",
            title: "3 chats archived",
            id: "archive-demo",
            actionProps: {
              children: "Undo",
              onClick: () => {
                toast.close("archive-demo");
                toast.add({ title: "Chats restored" });
              },
            },
          })
        }
      >
        Trigger toast
      </Button>
      <ToastStack />
    </ToastProvider>
  );
}
