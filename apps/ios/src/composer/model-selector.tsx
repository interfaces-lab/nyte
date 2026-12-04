import type { ModelInfo, ModelRef } from "@nyte-ai/sdk";
import type { HostClient } from "@nyte-ai/sdk/client";
import { LegendList } from "@legendapp/list/react-native";
import { SymbolView } from "expo-symbols";
import { useRef, useState } from "react";
import { Modal, Pressable, StyleSheet, TextInput, View } from "react-native";
import type { TextInputInstance } from "react-native";
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context";
import { css, html } from "react-strict-dom";
import { Button } from "../ui/button.tsx";
import { Unavailable } from "../ui/unavailable.tsx";
import { PickerRow } from "../ui/group.tsx";
import { Inset } from "../ui/layout.tsx";
import { SheetHeader } from "../ui/sheet.tsx";
import { useModelCatalog } from "./remote-models.ts";
import {
  tokens,
  useTheme,
  space,
  sizes,
  iconSizes,
  radii,
  typeScale,
  textStyles,
  textTones,
} from "../ui/theme.ts";
import { Loader } from "../ui/loader.tsx";

export function ModelPickerSheet({
  client,
  open,
  onClose,
  selectedModel,
  selectingModel,
  modelError,
  onSelect,
}: {
  client: HostClient;
  open: boolean;
  onClose: () => void;
  selectedModel: ModelRef | undefined;
  selectingModel: boolean;
  modelError: string | undefined;
  onSelect: (model: ModelInfo) => Promise<boolean>;
}) {
  return (
    <Modal
      visible={open}
      animationType="slide"
      presentationStyle="pageSheet"
      allowSwipeDismissal
      onRequestClose={onClose}
    >
      <SafeAreaProvider>
        <SheetBody
          client={client}
          open={open}
          onClose={onClose}
          selectedModel={selectedModel}
          selectingModel={selectingModel}
          modelError={modelError}
          onSelect={onSelect}
        />
      </SafeAreaProvider>
    </Modal>
  );
}

function SheetBody({
  client,
  open,
  onClose,
  selectedModel,
  selectingModel,
  modelError,
  onSelect,
}: Parameters<typeof ModelPickerSheet>[0]) {
  const theme = useTheme();
  const insets = useSafeAreaInsets();
  const searchRef = useRef<TextInputInstance>(null);
  const [query, setQuery] = useState("");
  const [seenOpen, setSeenOpen] = useState(open);

  if (seenOpen !== open) {
    setSeenOpen(open);

    if (open) setQuery("");
  }

  const { catalog, refresh } = useModelCatalog(client, open);

  const current =
    selectedModel ?? (catalog.kind === "ready" ? catalog.defaultModel?.ref : undefined);

  const models = catalog.kind === "ready" ? catalog.models : [];

  const selected = models.find(
    (model) => model.ref.id === current?.id && model.ref.provider === current.provider,
  );

  const search = query.trim().toLocaleLowerCase();

  const matches = models.filter((model) =>
    `${model.name} ${model.ref.provider} ${model.ref.id}`.toLocaleLowerCase().includes(search),
  );

  async function choose(model: ModelInfo) {
    if (selectedModel?.provider === model.ref.provider && selectedModel.id === model.ref.id) {
      onClose();

      return;
    }

    if (await onSelect(model)) onClose();
  }

  return (
    <View
      style={[sheet.body, { backgroundColor: theme.groupedSheet, paddingBottom: insets.bottom }]}
    >
      <SheetHeader title="Choose Model" onClose={onClose} closeLabel="Close model picker" />
      <Inset>
        <html.div style={styles.searchBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Focus model search"
            onPress={() => searchRef.current?.focus()}
          >
            <html.div style={styles.searchField}>
              <SymbolView
                name="magnifyingglass"
                size={iconSizes.check}
                weight="semibold"
                tintColor={theme.secondaryLabel}
              />
              <TextInput
                ref={searchRef}
                accessibilityLabel="Search models"
                value={query}
                onChangeText={setQuery}
                placeholder="Search models or providers"
                placeholderTextColor={theme.secondaryLabel}
                selectionColor={theme.link}
                autoCorrect={false}
                autoCapitalize="none"
                clearButtonMode="while-editing"
                returnKeyType="search"
                style={[sheet.search, { color: theme.label }]}
              />
            </html.div>
          </Pressable>
        </html.div>
      </Inset>
      {modelError === undefined ? null : (
        <Inset start="sheet" end="sheet">
          <html.p role="alert" style={[textStyles.meta, textTones.errorInk, styles.line]}>
            {modelError}
          </html.p>
        </Inset>
      )}
      {selectingModel ? (
        <Inset start="sheet" end="sheet">
          <html.div style={styles.progress} aria-live="polite">
            <Loader size={iconSizes.status} color={theme.secondaryLabel} />
            <html.span style={textStyles.meta}>Changing model…</html.span>
          </html.div>
        </Inset>
      ) : null}
      {catalog.kind === "loading" ? (
        <Inset start="sheet" end="sheet">
          <html.div style={styles.progress}>
            <Loader size={iconSizes.status} color={theme.secondaryLabel} />
            <html.span style={textStyles.meta}>Loading host models…</html.span>
          </html.div>
        </Inset>
      ) : catalog.kind === "failed" ? (
        <Inset>
          <html.div style={styles.failure}>
            <html.p role="alert" style={[textStyles.content, textTones.errorInk, styles.line]}>
              {catalog.message}
            </html.p>
            <Button label="Try Again" onPress={() => void refresh()} />
          </html.div>
        </Inset>
      ) : (
        <LegendList
          data={matches}
          keyExtractor={(model) => JSON.stringify([model.ref.provider, model.ref.id])}
          style={sheet.list}
          contentContainerStyle={sheet.content}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          renderItem={({ item, index }) => (
            <Inset>
              <html.div
                style={[
                  styles.card,
                  index === 0 && styles.first,
                  index === matches.length - 1 && styles.last,
                ]}
              >
                <PickerRow
                  title={item.name}
                  caption={`${item.ref.provider} / ${item.ref.id}`}
                  selected={item === selected}
                  accessibilityLabel={`${item.name}, ${item.ref.provider}${item === selected ? ", selected" : ""}`}
                  disabled={selectingModel}
                  separator={index !== matches.length - 1}
                  onPress={() => void choose(item)}
                />
              </html.div>
            </Inset>
          )}
          ListEmptyComponent={
            <Unavailable
              title={models.length === 0 ? "No models available" : "No matching models"}
              description={
                models.length === 0
                  ? "Enable a model on your Mac, then refresh."
                  : "Try another name or provider."
              }
            />
          }
        />
      )}
    </View>
  );
}

const sheet = StyleSheet.create({
  body: { flex: 1, paddingTop: space.sheet },
  search: {
    ...typeScale.rowLabel,
    flexGrow: 1,
    flexShrink: 1,
    minHeight: sizes.target,
    padding: 0,
  },
  list: { flex: 1 },
  content: { paddingTop: space.control, paddingBottom: space.gutter },
});

const styles = css.create({
  searchBar: {
    display: "flex",
    flexDirection: "column",
    paddingTop: space.tight,
    paddingBottom: space.slot,
  },
  searchField: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.control,
    minHeight: sizes.target,
    paddingInline: sizes.chipPadding,
    borderRadius: radii.bubble,
    borderCurve: "continuous",
    backgroundColor: tokens.translucentCard,
  },
  line: { margin: 0, textAlign: "start" },
  progress: {
    display: "flex",
    flexDirection: "row",
    alignItems: "center",
    gap: space.glyphLabel,
    paddingBlock: space.control,
  },
  failure: {
    display: "flex",
    flexDirection: "column",
    alignItems: "stretch",
    gap: space.slot,
    paddingBlock: space.control,
  },
  card: { display: "flex", flexDirection: "column", backgroundColor: tokens.groupedCard },
  first: {
    borderTopLeftRadius: radii.group,
    borderTopRightRadius: radii.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  last: {
    borderBottomLeftRadius: radii.group,
    borderBottomRightRadius: radii.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
});
