import { Canvas, Path, Skia, type SkPath } from "@shopify/react-native-skia";
import { useState } from "react";
import { Button, Image, View } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";

import { hostCall } from "../relay/relay-socket";

/** Draws on a picture before it is attached. */
export function AnnotateScreen({ picture, onDone }: { picture: string; onDone: () => void }) {
  const [strokes, setStrokes] = useState<readonly SkPath[]>([]);
  const draw = Gesture.Pan()
    .runOnJS(true)
    .onBegin(({ x, y }) => setStrokes((all) => [...all, Skia.Path.Make().moveTo(x, y)]))
    .onUpdate(({ x, y }) =>
      setStrokes((all) => [...all.slice(0, -1), (all.at(-1) ?? Skia.Path.Make()).copy().lineTo(x, y)]),
    );
  const save = async () => {
    await hostCall("files.write", { picture, strokes: strokes.map((path) => path.toSVGString()) });
    onDone();
  };
  return (
    <View style={{ flex: 1 }}>
      <Image source={{ uri: picture }} style={{ flex: 1 }} />
      <GestureDetector gesture={draw}>
        <Canvas style={{ position: "absolute", inset: 0 }}>
          {strokes.map((path, index) => (
            <Path key={index} color="red" path={path} strokeWidth={4} style="stroke" />
          ))}
        </Canvas>
      </GestureDetector>
      <Button onPress={() => setStrokes((all) => all.slice(0, -1))} title="Undo" />
      <Button onPress={() => void save()} title="Done" />
    </View>
  );
}
