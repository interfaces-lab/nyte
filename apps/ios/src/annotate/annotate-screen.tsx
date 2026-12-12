import { useReducer, useRef, useState } from "react";
import { Alert, Image, StatusBar, StyleSheet, View } from "react-native";
import type { ViewInstance } from "react-native";
import { router } from "expo-router";
import { Stack } from "expo-router/stack";
import { useHeaderHeight } from "expo-router/react-navigation";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { captureRef } from "react-native-view-shot";
import type { IdChat } from "@nyte-ai/sdk/server";
import { useStagedPhotos } from "../composer/drafts.ts";
import { prepareImage } from "../media/attachments.ts";
import { discardAttachment } from "../media/files-picker.ts";
import type { StagedPhoto } from "../media/staged-photos.ts";
import { DarkScheme } from "../ui/dark-scheme.tsx";
import { KeyboardDock } from "../ui/keyboard.tsx";
import { Loader } from "../ui/loader.tsx";
import { NotFound } from "../ui/not-found.tsx";
import { useTheme, space, iconSizes } from "../ui/theme.ts";
import type { MarkupInk } from "../ui/theme.ts";
import { useMountEffect } from "../ui/use-mount-effect.ts";
import { MarkupCanvas } from "./markup-canvas.tsx";
import { CommentField, InkSwatches, MarkupHint, PointChips } from "./markup-controls.tsx";
import { markupReducer, pointMarks, savedMarks } from "./markup-model.ts";

interface Size {
  readonly width: number;
  readonly height: number;
}

/**
 * Markup for a photo staged in a chat's composer, or New Agent's without `chat`. Saving draws the
 * markup into a new copy of the photo, and the copy it replaces is deleted.
 */
export function AnnotateScreen({ chat, photoId }: { chat: IdChat | undefined; photoId: string }) {
  const staged = useStagedPhotos(chat);
  const photo = staged.photos.find((candidate) => candidate.id === photoId);

  if (photo === undefined) {
    return (
      <NotFound title="This photo is gone" description="It was sent or removed from the draft." />
    );
  }

  return (
    <DarkScheme>
      <MarkupEditor
        photo={photo}
        onSave={(markup) => {
          const replaced = photo.markup?.drawn.uri;
          staged.update((current) =>
            current.map((candidate) =>
              candidate.id === photo.id ? { ...candidate, markup } : candidate,
            ),
          );

          if (replaced !== undefined) discardAttachment(replaced);
        }}
      />
    </DarkScheme>
  );
}

function MarkupEditor({
  photo,
  onSave,
}: {
  photo: StagedPhoto;
  onSave: (markup: StagedPhoto["markup"]) => void;
}) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const headerHeight = useHeaderHeight();
  const initial = photo.markup?.marks ?? [];
  const [markup, dispatch] = useReducer(markupReducer, { marks: initial, selected: undefined });
  const [ink, setInk] = useState<MarkupInk>("red");
  const [area, setArea] = useState<Size>();
  const [aspect, setAspect] = useState<number | null>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();
  const canvasRef = useRef<ViewInstance>(null);
  const uri = photo.original.uri;
  const points = pointMarks(markup.marks);
  const selected = points.find((point) => point.number === markup.selected);
  const size = area === undefined || aspect === undefined ? undefined : fitPhoto(area, aspect);

  useMountEffect(() => {
    Image.getSize(
      uri,
      (width, height) => setAspect(width > 0 && height > 0 ? width / height : null),
      () => setAspect(null),
    );
  });

  const cancel = () => {
    if (markup.marks === initial) {
      router.back();

      return;
    }

    Alert.alert("Discard Changes", "Your changes to this photo's markup are lost.", [
      { text: "Keep Editing", style: "cancel" },
      { text: "Discard Changes", style: "destructive", onPress: () => router.back() },
    ]);
  };

  const save = () => {
    if (saving) return;

    if (markup.marks.length === 0) {
      onSave(undefined);
      router.back();

      return;
    }

    setSaving(true);
    setError(undefined);
    void captureRef(canvasRef, { format: "jpg", quality: 0.9 })
      .then(prepareImage)
      .then(
        (drawn) => {
          onSave({ drawn, marks: savedMarks(markup.marks) });
          router.back();
        },
        () => {
          setError("Couldn't save the markup. Try again.");
          setSaving(false);
        },
      );
  };

  return (
    <View style={[frame.screen, { backgroundColor: theme.paper, paddingTop: headerHeight }]}>
      <StatusBar barStyle="light-content" />
      <Stack.Toolbar placement="left">
        <Stack.Toolbar.Button
          icon="xmark"
          accessibilityLabel="Cancel markup"
          disabled={saving}
          onPress={cancel}
        />
      </Stack.Toolbar>
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button
          icon="arrow.uturn.backward"
          accessibilityLabel="Undo last mark"
          disabled={saving || markup.marks.length === 0}
          onPress={() => dispatch({ kind: "undo" })}
        />
        <Stack.Toolbar.Button
          icon="checkmark"
          variant="prominent"
          accessibilityLabel="Save markup"
          disabled={saving}
          onPress={save}
        />
      </Stack.Toolbar>
      <View
        style={frame.stage}
        onLayout={(event) =>
          setArea({
            width: event.nativeEvent.layout.width,
            height: event.nativeEvent.layout.height,
          })
        }
      >
        {size === undefined ? (
          <Loader size={iconSizes.row} color={theme.secondaryLabel} />
        ) : (
          <MarkupCanvas
            uri={uri}
            size={size}
            markup={markup}
            ink={ink}
            saving={saving}
            canvasRef={canvasRef}
            dispatch={dispatch}
          />
        )}
      </View>
      <KeyboardDock bottomInset={insets.bottom}>
        <View style={[frame.controls, { paddingBottom: insets.bottom + space.gutter }]}>
          <InkSwatches ink={ink} disabled={saving} onChoose={setInk} />
          <PointChips
            points={points}
            selected={markup.selected}
            disabled={saving}
            onAdd={() => dispatch({ kind: "place", spot: { x: 0.5, y: 0.5 } })}
            dispatch={dispatch}
          />
          {selected === undefined ? null : (
            <CommentField point={selected} disabled={saving} dispatch={dispatch} />
          )}
          {selected === undefined || error !== undefined ? (
            <MarkupHint saving={saving} error={error} />
          ) : null}
        </View>
      </KeyboardDock>
    </View>
  );
}

function fitPhoto(area: Size, aspect: number | null): Size {
  const width = Math.max(0, area.width - space.gutter * 2);
  const height = Math.max(0, area.height - space.gutter * 2);

  if (aspect === null || width === 0 || height === 0) return { width, height };

  return width / height > aspect
    ? { width: height * aspect, height }
    : { width, height: width / aspect };
}

const frame = StyleSheet.create({
  screen: { flex: 1 },
  stage: { flex: 1, alignItems: "center", justifyContent: "center" },
  controls: { gap: space.tight, paddingTop: space.control },
});
