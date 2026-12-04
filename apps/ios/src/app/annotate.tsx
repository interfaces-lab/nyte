import { useLocalSearchParams } from "expo-router";
import { AnnotateScreen } from "../annotate/annotate-screen.tsx";
import { firstParam } from "../ui/route-params.ts";
import { NotFound } from "../ui/not-found.tsx";

export default function Annotate() {
  const params = useLocalSearchParams<{ imageId: string; uri: string }>();
  const imageId = firstParam(params.imageId);
  const uri = firstParam(params.uri);

  if (imageId === undefined || imageId === "" || uri === undefined || uri === "") {
    return (
      <NotFound title="No photo to mark up" description="Attach a photo first, then open markup." />
    );
  }

  return <AnnotateScreen imageId={imageId} uri={uri} />;
}
