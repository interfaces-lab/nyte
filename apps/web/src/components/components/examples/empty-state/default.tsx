import { EmptyState } from "@nyte-ai/ui/empty-state";
import { Icon } from "@nyte-ai/ui/icon";
import { Input, InputGroup } from "@nyte-ai/ui/input";
import { Kbd } from "@nyte-ai/ui/kbd";
import { Row } from "@nyte-ai/ui/row";
import { create } from "@stylexjs/stylex";

const RECENT = ["src/app.tsx", "src/routes/index.tsx", "package.json"];

export function Component() {
  return (
    <EmptyState xstyle={styles.root}>
      <InputGroup>
        <Icon name="search" size="md" />
        <Input aria-label="Go to file" placeholder="Go to file…" />
      </InputGroup>
      <EmptyState.Section title="Start">
        <Row interactive>
          <Row.Primary onClick={() => {}}>
            <Row.Leading>
              <Icon name="search" size="md" />
            </Row.Leading>
            <Row.Label>Search in Files</Row.Label>
            <Row.Meta>
              <Kbd keys={["⇧", "⌘", "F"]} variant="plain" />
            </Row.Meta>
          </Row.Primary>
        </Row>
      </EmptyState.Section>
      <EmptyState.Section title="Recent">
        {RECENT.map((path) => (
          <Row key={path} interactive>
            <Row.Primary onClick={() => {}}>
              <Row.Leading>
                <Icon name="file" size="md" />
              </Row.Leading>
              <Row.Label>{path}</Row.Label>
            </Row.Primary>
          </Row>
        ))}
      </EmptyState.Section>
    </EmptyState>
  );
}

const styles = create({ root: { width: "100%", maxWidth: 480 } });
