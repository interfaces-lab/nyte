import type { TestsCovered, TestsFailure } from "@nyte-ai/sdk/server";
import { Button } from "@nyte-ai/ui/button";
import { FileTypeIcon } from "@nyte-ai/ui/file-type-icon";
import { Loader } from "@nyte-ai/ui/loader";
import { Row } from "@nyte-ai/ui/row";
import { hairline } from "@nyte-ai/ui/styles/hairline.stylex";
import { control, space } from "@nyte-ai/ui/styles/schema.stylex";
import { text, truncate } from "@nyte-ai/ui/styles/text.stylex";
import { role, type } from "@nyte-ai/ui/styles/vars.stylex";
import { create, props } from "@stylexjs/stylex";
import type { ReactElement } from "react";
import { ShareBar } from "../settings/usage-parts.tsx";
import { baseName } from "./format.ts";
import {
  askedLabel,
  failureLine,
  lineNow,
  resultHolds,
  runNotes,
  runSummary,
  useTestRuns,
} from "./test-runs.ts";
import { failureName, SendFailureButton, TestStateIcon } from "./test-view.tsx";

interface TestsPanelProps {
  readonly onSelect: (path: string, line: number) => void;
  readonly onClose: () => void;
}

function FailureRow({
  failure,
  at,
  opens,
  current,
  onSelect,
}: {
  readonly failure: TestsFailure;
  readonly at: number | undefined;
  readonly opens: boolean;
  readonly current: boolean;
  readonly onSelect: TestsPanelProps["onSelect"];
}): ReactElement {
  const name = failureName(failure);
  const message = failureLine(failure);
  const line = at === undefined ? "" : `:${String(at)}`;

  return (
    <Row interactive={opens} title={failure.message}>
      <Row.Primary
        aria-label={`${name}: ${message}, ${failure.path}${line}${current ? "" : ", out of date"}`}
        disabled={!opens}
        onClick={() => onSelect(failure.path, at ?? 1)}
      >
        <Row.Leading>
          <TestStateIcon state="failed" current={current} />
        </Row.Leading>
        <Row.Label xstyle={styles.name}>{name}</Row.Label>
        <span {...props(styles.message, truncate)}>{message}</span>
        <Row.Meta>
          <span {...props(styles.meta)}>
            {!current && <span {...props(styles.quiet)}>Out of date</span>}
            <span {...props(styles.location)}>
              {baseName(failure.path)}
              {line}
            </span>
          </span>
        </Row.Meta>
      </Row.Primary>
      <Row.Actions>
        <SendFailureButton failure={failure} size="sm" />
      </Row.Actions>
    </Row>
  );
}

function CoverageRow({
  covered,
  missed,
  current,
  onSelect,
}: {
  readonly covered: TestsCovered;
  readonly missed: number | undefined;
  readonly current: boolean;
  readonly onSelect: TestsPanelProps["onSelect"];
}): ReactElement {
  const share = covered.total === 0 ? undefined : covered.covered / covered.total;
  const said = share === undefined ? "–" : `${String(Math.floor(share * 100))}%`;
  const counted = `${String(covered.covered)} of ${String(covered.total)} ${covered.unit}`;

  return (
    <Row interactive>
      <Row.Primary
        aria-label={`${covered.path}: ${said}, ${counted}${current ? "" : ", out of date"}`}
        onClick={() => onSelect(covered.path, missed ?? 1)}
      >
        <Row.Leading>
          <FileTypeIcon path={covered.path} />
        </Row.Leading>
        <Row.Label>{covered.path}</Row.Label>
        <Row.Meta>
          <span {...props(styles.meta)}>
            {!current && <span {...props(styles.quiet)}>Out of date</span>}
            <span {...props(styles.counted)}>{counted}</span>
            <span {...props(styles.bar)}>
              <ShareBar share={share ?? 0} tint={undefined} />
            </span>
            <span {...props(styles.share)}>{said}</span>
          </span>
        </Row.Meta>
      </Row.Primary>
    </Row>
  );
}

export function TestsPanel({ onSelect, onClose }: TestsPanelProps): ReactElement | null {
  const { runs, state } = useTestRuns();
  const { run, coverage } = state;

  if (runs === null) return null;
  const going = run?.phase === "running";
  const failures = run?.result?.failures ?? [];
  const notes = run === undefined ? [] : runNotes(run);
  const outputs = (run?.result?.runs ?? []).filter((ran) => ran.output !== undefined);

  return (
    <section aria-label="Tests" {...props(styles.root, hairline.blockStart)}>
      <header {...props(styles.header, hairline.blockEnd)}>
        <div {...props(styles.headerStart)}>
          <span {...props(text.sm, styles.heading)}>Tests</span>
          {run !== undefined && (
            <span role="status" {...props(text.sm, styles.summary)}>
              {going && <Loader />}
              <span {...props(truncate)}>
                {going ? runSummary(run) : `${askedLabel(run.asked)}: ${runSummary(run)}`}
              </span>
            </span>
          )}
        </div>
        <div {...props(styles.actions)}>
          {coverage !== undefined && (
            <Button size="sm" onClick={() => runs.clearCoverage()}>
              Clear Coverage
            </Button>
          )}
          {going ? (
            <Button size="sm" icon="square" onClick={() => runs.stop()}>
              Stop
            </Button>
          ) : (
            run !== undefined && (
              <Button size="sm" icon="refresh" onClick={() => void runs.again()}>
                Run Again
              </Button>
            )
          )}
          <Button
            size="sm"
            variant="ghost"
            iconOnly
            icon="chevron-down"
            aria-label="Hide Tests"
            onClick={onClose}
          />
        </div>
      </header>

      <div aria-busy={going} {...props(styles.body)}>
        {notes.map((note) => (
          <p key={note} role="note" {...props(text.sm, styles.note, hairline.blockEnd)}>
            {note}
          </p>
        ))}
        {run === undefined && coverage === undefined && (
          <p {...props(text.sm, styles.empty)}>No tests have run.</p>
        )}
        {failures.length > 0 && (
          <div role="group" aria-label="Failures" {...props(styles.list)}>
            {failures.map((failure, index) => (
              <FailureRow
                // oxlint-disable-next-line react/no-array-index-key -- the failures of a run are fixed, and two can be the same
                key={index}
                failure={failure}
                at={lineNow(state, failure) ?? failure.line}
                opens={runs.opens(failure)}
                current={resultHolds(state, failure.path, runs.version(failure))}
                onSelect={onSelect}
              />
            ))}
          </div>
        )}
        {run?.phase === "ended" &&
          failures.length === 0 &&
          run.result?.answer.state === "complete" && (
            <p {...props(text.sm, styles.empty)}>No failures.</p>
          )}
        {coverage !== undefined && (
          <div role="group" aria-label="Coverage" {...props(styles.list)}>
            <span {...props(text.sm, styles.section)}>Coverage</span>
            {coverage.files.length === 0 && (
              <p {...props(text.sm, styles.empty)}>The tests ran no file that is measured.</p>
            )}
            {coverage.files.map((covered) => (
              <CoverageRow
                key={covered.path}
                covered={covered}
                missed={state.missed.get(covered.path)?.[0]}
                current={resultHolds(state, covered.path, coverage.versions[covered.path])}
                onSelect={onSelect}
              />
            ))}
          </div>
        )}
        {outputs.map((ran) => (
          <div
            key={`${ran.folder}:${ran.runner}`}
            role="group"
            aria-label={`Output of ${ran.runner}`}
            {...props(styles.list)}
          >
            <span {...props(text.sm, styles.section)}>
              Output of {ran.runner}
              {ran.cut !== undefined && `, without its first ${String(ran.cut)} lines`}
            </span>
            <pre {...props(styles.output)}>{ran.output}</pre>
          </div>
        ))}
      </div>
    </section>
  );
}

const styles = create({
  root: {
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
    flex: 1,
    color: role.contentPrimary,
  },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    gap: space.s2,
    minHeight: control.heightLg,
    paddingBlock: space.s1,
    paddingInlineStart: space.s3,
    paddingInlineEnd: space.s1_5,
    flexShrink: 0,
  },
  headerStart: { display: "flex", alignItems: "center", gap: space.s2_5, minWidth: 0 },
  heading: { color: role.contentPrimary, fontWeight: type.weightMedium, flexShrink: 0 },
  summary: {
    display: "flex",
    alignItems: "center",
    gap: space.s1_5,
    minWidth: 0,
    color: role.contentSecondary,
    fontVariantNumeric: "tabular-nums",
  },
  actions: { display: "flex", alignItems: "center", gap: space.s0_5, flexShrink: 0 },
  body: {
    display: "flex",
    flexDirection: "column",
    flex: 1,
    minHeight: 0,
    overflowY: "auto",
    overscrollBehavior: "contain",
  },
  list: {
    display: "flex",
    flexDirection: "column",
    flexShrink: 0,
    gap: space.px,
    padding: space.s1_5,
  },
  section: {
    paddingBlock: space.s0_5,
    paddingInline: space.s1_5,
    color: role.contentSecondary,
    fontWeight: type.weightMedium,
  },
  note: {
    margin: 0,
    paddingBlock: space.s1_5,
    paddingInline: space.s3,
    flexShrink: 0,
    color: role.contentSecondary,
    textWrap: "pretty",
    overflowWrap: "anywhere",
  },
  name: { flexGrow: 0, flexShrink: 1, flexBasis: "auto" },
  message: {
    flex: 1,
    minWidth: 0,
    color: role.contentTertiary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
  },
  location: {
    color: role.contentSecondary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    fontVariantNumeric: "tabular-nums",
  },
  meta: { display: "inline-flex", alignItems: "center", gap: space.s2 },
  quiet: { color: role.contentTertiary },
  counted: { color: role.contentTertiary, fontVariantNumeric: "tabular-nums" },
  bar: { display: "inline-flex", width: 80 },
  share: {
    minWidth: "4ch",
    color: role.contentPrimary,
    fontVariantNumeric: "tabular-nums",
    textAlign: "end",
  },
  empty: {
    margin: 0,
    paddingBlock: space.s4,
    paddingInline: space.s3,
    color: role.contentTertiary,
    textWrap: "pretty",
  },
  output: {
    margin: 0,
    paddingInline: space.s1_5,
    color: role.contentPrimary,
    fontFamily: type.fontMono,
    fontSize: type.fontSm,
    lineHeight: type.leadingSm,
    whiteSpace: "pre-wrap",
    overflowWrap: "anywhere",
    userSelect: "text",
  },
});
