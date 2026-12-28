import { use, useState } from "react";
import { AnnotationLines } from "./annotation-lines.ts";
import { DebuggerContext } from "./debugger.ts";
import { DocumentDebug } from "./document-debug.ts";
import { GutterSlots } from "../editing/gutter-slots.ts";
import { TestRunsContext } from "./test-runs.ts";
import { DocumentTests } from "./test-session.ts";

export interface DocumentMarks {
  /** The lines of the document that have something under them. */
  readonly annotations: AnnotationLines;
  readonly slots: GutterSlots;
  readonly tests: DocumentTests | null;
  readonly debug: DocumentDebug | null;
}

/** What one document shows beside its text: its tests, its breakpoints and what is under its lines. */
export function useDocumentMarks(
  path: string,
  viewer: ConstructorParameters<typeof AnnotationLines>[1],
  textAt: (line: number) => string | undefined,
): DocumentMarks {
  const runs = use(TestRunsContext);
  const debug = use(DebuggerContext);
  const [held] = useState(() => {
    const annotations = new AnnotationLines(path, viewer);
    const slots = new GutterSlots();

    return {
      annotations,
      slots,
      tests: runs === null ? null : new DocumentTests(path, runs, annotations, slots),
      debug: debug === null ? null : new DocumentDebug({ path, debug, annotations, slots, textAt }),
    };
  });

  return held;
}
