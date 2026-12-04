import { useLocalSearchParams } from "expo-router";
import { asId } from "@nyte-ai/schema";
import { AnnotateScreen } from "../annotate/annotate-screen.tsx";
import { firstParam } from "../ui/route-params.ts";
import { NotFound } from "../ui/not-found.tsx";

/** `/annotate?photo=…` marks up a photo staged in New Agent; `&chat=…` one staged in that chat. */
export default function Annotate() {
  const params = useLocalSearchParams<{ photo?: string; chat?: string }>();
  const photo = firstParam(params.photo);
  const chat = firstParam(params.chat);

  if (photo === undefined || photo === "" || chat === "") {
    return (
      <NotFound title="No photo to mark up" description="Attach a photo first, then open markup." />
    );
  }

  return (
    <AnnotateScreen
      sessionId={chat === undefined ? undefined : asId<"session">(chat)}
      photoId={photo}
    />
  );
}
