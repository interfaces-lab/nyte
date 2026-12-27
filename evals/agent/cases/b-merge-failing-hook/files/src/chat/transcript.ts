export interface Row {
  readonly key: string;
  readonly height: number;
}

/** Measures a text row at density step 1. */
export function measureText1(lines: number): Row {
  const padding = 4;
  const leading = 17;
  return { key: "text-1", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 1. */
export function measureReasoning1(lines: number): Row {
  const padding = 6;
  const leading = 17;
  return { key: "reasoning-1", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 1. */
export function measureShell1(lines: number): Row {
  const padding = 8;
  const leading = 17;
  return { key: "shell-1", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 1. */
export function measureEdit1(lines: number): Row {
  const padding = 10;
  const leading = 17;
  return { key: "edit-1", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 1. */
export function measureRead1(lines: number): Row {
  const padding = 12;
  const leading = 17;
  return { key: "read-1", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 1. */
export function measureList1(lines: number): Row {
  const padding = 4;
  const leading = 17;
  return { key: "list-1", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 1. */
export function measureSearch1(lines: number): Row {
  const padding = 6;
  const leading = 17;
  return { key: "search-1", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 1. */
export function measureBrowser1(lines: number): Row {
  const padding = 8;
  const leading = 17;
  return { key: "browser-1", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 1. */
export function measureQuestion1(lines: number): Row {
  const padding = 10;
  const leading = 17;
  return { key: "question-1", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 1. */
export function measureCanvas1(lines: number): Row {
  const padding = 12;
  const leading = 17;
  return { key: "canvas-1", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 1. */
export function measureJob1(lines: number): Row {
  const padding = 4;
  const leading = 17;
  return { key: "job-1", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 1. */
export function measureDelegate1(lines: number): Row {
  const padding = 6;
  const leading = 17;
  return { key: "delegate-1", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 1. */
export function measureReport1(lines: number): Row {
  const padding = 8;
  const leading = 17;
  return { key: "report-1", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 1. */
export function measureNotice1(lines: number): Row {
  const padding = 10;
  const leading = 17;
  return { key: "notice-1", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 2. */
export function measureText2(lines: number): Row {
  const padding = 12;
  const leading = 18;
  return { key: "text-2", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 2. */
export function measureReasoning2(lines: number): Row {
  const padding = 4;
  const leading = 18;
  return { key: "reasoning-2", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 2. */
export function measureShell2(lines: number): Row {
  const padding = 6;
  const leading = 18;
  return { key: "shell-2", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 2. */
export function measureEdit2(lines: number): Row {
  const padding = 8;
  const leading = 18;
  return { key: "edit-2", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 2. */
export function measureRead2(lines: number): Row {
  const padding = 10;
  const leading = 18;
  return { key: "read-2", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 2. */
export function measureList2(lines: number): Row {
  const padding = 12;
  const leading = 18;
  return { key: "list-2", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 2. */
export function measureSearch2(lines: number): Row {
  const padding = 4;
  const leading = 18;
  return { key: "search-2", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 2. */
export function measureBrowser2(lines: number): Row {
  const padding = 6;
  const leading = 18;
  return { key: "browser-2", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 2. */
export function measureQuestion2(lines: number): Row {
  const padding = 8;
  const leading = 18;
  return { key: "question-2", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 2. */
export function measureCanvas2(lines: number): Row {
  const padding = 10;
  const leading = 18;
  return { key: "canvas-2", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 2. */
export function measureJob2(lines: number): Row {
  const padding = 12;
  const leading = 18;
  return { key: "job-2", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 2. */
export function measureDelegate2(lines: number): Row {
  const padding = 4;
  const leading = 18;
  return { key: "delegate-2", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 2. */
export function measureReport2(lines: number): Row {
  const padding = 6;
  const leading = 18;
  return { key: "report-2", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 2. */
export function measureNotice2(lines: number): Row {
  const padding = 8;
  const leading = 18;
  return { key: "notice-2", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 3. */
export function measureText3(lines: number): Row {
  const padding = 10;
  const leading = 19;
  return { key: "text-3", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 3. */
export function measureReasoning3(lines: number): Row {
  const padding = 12;
  const leading = 19;
  return { key: "reasoning-3", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 3. */
export function measureShell3(lines: number): Row {
  const padding = 4;
  const leading = 19;
  return { key: "shell-3", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 3. */
export function measureEdit3(lines: number): Row {
  const padding = 6;
  const leading = 19;
  return { key: "edit-3", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 3. */
export function measureRead3(lines: number): Row {
  const padding = 8;
  const leading = 19;
  return { key: "read-3", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 3. */
export function measureList3(lines: number): Row {
  const padding = 10;
  const leading = 19;
  return { key: "list-3", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 3. */
export function measureSearch3(lines: number): Row {
  const padding = 12;
  const leading = 19;
  return { key: "search-3", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 3. */
export function measureBrowser3(lines: number): Row {
  const padding = 4;
  const leading = 19;
  return { key: "browser-3", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 3. */
export function measureQuestion3(lines: number): Row {
  const padding = 6;
  const leading = 19;
  return { key: "question-3", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 3. */
export function measureCanvas3(lines: number): Row {
  const padding = 8;
  const leading = 19;
  return { key: "canvas-3", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 3. */
export function measureJob3(lines: number): Row {
  const padding = 10;
  const leading = 19;
  return { key: "job-3", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 3. */
export function measureDelegate3(lines: number): Row {
  const padding = 12;
  const leading = 19;
  return { key: "delegate-3", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 3. */
export function measureReport3(lines: number): Row {
  const padding = 4;
  const leading = 19;
  return { key: "report-3", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 3. */
export function measureNotice3(lines: number): Row {
  const padding = 6;
  const leading = 19;
  return { key: "notice-3", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 4. */
export function measureText4(lines: number): Row {
  const padding = 8;
  const leading = 20;
  return { key: "text-4", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 4. */
export function measureReasoning4(lines: number): Row {
  const padding = 10;
  const leading = 20;
  return { key: "reasoning-4", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 4. */
export function measureShell4(lines: number): Row {
  const padding = 12;
  const leading = 20;
  return { key: "shell-4", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 4. */
export function measureEdit4(lines: number): Row {
  const padding = 4;
  const leading = 20;
  return { key: "edit-4", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 4. */
export function measureRead4(lines: number): Row {
  const padding = 6;
  const leading = 20;
  return { key: "read-4", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 4. */
export function measureList4(lines: number): Row {
  const padding = 8;
  const leading = 20;
  return { key: "list-4", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 4. */
export function measureSearch4(lines: number): Row {
  const padding = 10;
  const leading = 20;
  return { key: "search-4", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 4. */
export function measureBrowser4(lines: number): Row {
  const padding = 12;
  const leading = 20;
  return { key: "browser-4", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 4. */
export function measureQuestion4(lines: number): Row {
  const padding = 4;
  const leading = 20;
  return { key: "question-4", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 4. */
export function measureCanvas4(lines: number): Row {
  const padding = 6;
  const leading = 20;
  return { key: "canvas-4", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 4. */
export function measureJob4(lines: number): Row {
  const padding = 8;
  const leading = 20;
  return { key: "job-4", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 4. */
export function measureDelegate4(lines: number): Row {
  const padding = 10;
  const leading = 20;
  return { key: "delegate-4", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 4. */
export function measureReport4(lines: number): Row {
  const padding = 12;
  const leading = 20;
  return { key: "report-4", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 4. */
export function measureNotice4(lines: number): Row {
  const padding = 4;
  const leading = 20;
  return { key: "notice-4", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 5. */
export function measureText5(lines: number): Row {
  const padding = 6;
  const leading = 21;
  return { key: "text-5", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 5. */
export function measureReasoning5(lines: number): Row {
  const padding = 8;
  const leading = 21;
  return { key: "reasoning-5", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 5. */
export function measureShell5(lines: number): Row {
  const padding = 10;
  const leading = 21;
  return { key: "shell-5", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 5. */
export function measureEdit5(lines: number): Row {
  const padding = 12;
  const leading = 21;
  return { key: "edit-5", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 5. */
export function measureRead5(lines: number): Row {
  const padding = 4;
  const leading = 21;
  return { key: "read-5", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 5. */
export function measureList5(lines: number): Row {
  const padding = 6;
  const leading = 21;
  return { key: "list-5", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 5. */
export function measureSearch5(lines: number): Row {
  const padding = 8;
  const leading = 21;
  return { key: "search-5", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 5. */
export function measureBrowser5(lines: number): Row {
  const padding = 10;
  const leading = 21;
  return { key: "browser-5", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 5. */
export function measureQuestion5(lines: number): Row {
  const padding = 12;
  const leading = 21;
  return { key: "question-5", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 5. */
export function measureCanvas5(lines: number): Row {
  const padding = 4;
  const leading = 21;
  return { key: "canvas-5", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 5. */
export function measureJob5(lines: number): Row {
  const padding = 6;
  const leading = 21;
  return { key: "job-5", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 5. */
export function measureDelegate5(lines: number): Row {
  const padding = 8;
  const leading = 21;
  return { key: "delegate-5", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 5. */
export function measureReport5(lines: number): Row {
  const padding = 10;
  const leading = 21;
  return { key: "report-5", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 5. */
export function measureNotice5(lines: number): Row {
  const padding = 12;
  const leading = 21;
  return { key: "notice-5", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 6. */
export function measureText6(lines: number): Row {
  const padding = 4;
  const leading = 22;
  return { key: "text-6", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 6. */
export function measureReasoning6(lines: number): Row {
  const padding = 6;
  const leading = 22;
  return { key: "reasoning-6", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 6. */
export function measureShell6(lines: number): Row {
  const padding = 8;
  const leading = 22;
  return { key: "shell-6", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 6. */
export function measureEdit6(lines: number): Row {
  const padding = 10;
  const leading = 22;
  return { key: "edit-6", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 6. */
export function measureRead6(lines: number): Row {
  const padding = 12;
  const leading = 22;
  return { key: "read-6", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 6. */
export function measureList6(lines: number): Row {
  const padding = 4;
  const leading = 22;
  return { key: "list-6", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 6. */
export function measureSearch6(lines: number): Row {
  const padding = 6;
  const leading = 22;
  return { key: "search-6", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 6. */
export function measureBrowser6(lines: number): Row {
  const padding = 8;
  const leading = 22;
  return { key: "browser-6", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 6. */
export function measureQuestion6(lines: number): Row {
  const padding = 10;
  const leading = 22;
  return { key: "question-6", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 6. */
export function measureCanvas6(lines: number): Row {
  const padding = 12;
  const leading = 22;
  return { key: "canvas-6", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 6. */
export function measureJob6(lines: number): Row {
  const padding = 4;
  const leading = 22;
  return { key: "job-6", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 6. */
export function measureDelegate6(lines: number): Row {
  const padding = 6;
  const leading = 22;
  return { key: "delegate-6", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 6. */
export function measureReport6(lines: number): Row {
  const padding = 8;
  const leading = 22;
  return { key: "report-6", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 6. */
export function measureNotice6(lines: number): Row {
  const padding = 10;
  const leading = 22;
  return { key: "notice-6", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 7. */
export function measureText7(lines: number): Row {
  const padding = 12;
  const leading = 23;
  return { key: "text-7", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 7. */
export function measureReasoning7(lines: number): Row {
  const padding = 4;
  const leading = 23;
  return { key: "reasoning-7", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 7. */
export function measureShell7(lines: number): Row {
  const padding = 6;
  const leading = 23;
  return { key: "shell-7", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 7. */
export function measureEdit7(lines: number): Row {
  const padding = 8;
  const leading = 23;
  return { key: "edit-7", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 7. */
export function measureRead7(lines: number): Row {
  const padding = 10;
  const leading = 23;
  return { key: "read-7", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 7. */
export function measureList7(lines: number): Row {
  const padding = 12;
  const leading = 23;
  return { key: "list-7", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 7. */
export function measureSearch7(lines: number): Row {
  const padding = 4;
  const leading = 23;
  return { key: "search-7", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 7. */
export function measureBrowser7(lines: number): Row {
  const padding = 6;
  const leading = 23;
  return { key: "browser-7", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 7. */
export function measureQuestion7(lines: number): Row {
  const padding = 8;
  const leading = 23;
  return { key: "question-7", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 7. */
export function measureCanvas7(lines: number): Row {
  const padding = 10;
  const leading = 23;
  return { key: "canvas-7", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 7. */
export function measureJob7(lines: number): Row {
  const padding = 12;
  const leading = 23;
  return { key: "job-7", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 7. */
export function measureDelegate7(lines: number): Row {
  const padding = 4;
  const leading = 23;
  return { key: "delegate-7", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 7. */
export function measureReport7(lines: number): Row {
  const padding = 6;
  const leading = 23;
  return { key: "report-7", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 7. */
export function measureNotice7(lines: number): Row {
  const padding = 8;
  const leading = 23;
  return { key: "notice-7", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 8. */
export function measureText8(lines: number): Row {
  const padding = 10;
  const leading = 24;
  return { key: "text-8", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 8. */
export function measureReasoning8(lines: number): Row {
  const padding = 12;
  const leading = 24;
  return { key: "reasoning-8", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 8. */
export function measureShell8(lines: number): Row {
  const padding = 4;
  const leading = 24;
  return { key: "shell-8", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 8. */
export function measureEdit8(lines: number): Row {
  const padding = 6;
  const leading = 24;
  return { key: "edit-8", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 8. */
export function measureRead8(lines: number): Row {
  const padding = 8;
  const leading = 24;
  return { key: "read-8", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 8. */
export function measureList8(lines: number): Row {
  const padding = 10;
  const leading = 24;
  return { key: "list-8", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 8. */
export function measureSearch8(lines: number): Row {
  const padding = 12;
  const leading = 24;
  return { key: "search-8", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 8. */
export function measureBrowser8(lines: number): Row {
  const padding = 4;
  const leading = 24;
  return { key: "browser-8", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 8. */
export function measureQuestion8(lines: number): Row {
  const padding = 6;
  const leading = 24;
  return { key: "question-8", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 8. */
export function measureCanvas8(lines: number): Row {
  const padding = 8;
  const leading = 24;
  return { key: "canvas-8", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 8. */
export function measureJob8(lines: number): Row {
  const padding = 10;
  const leading = 24;
  return { key: "job-8", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 8. */
export function measureDelegate8(lines: number): Row {
  const padding = 12;
  const leading = 24;
  return { key: "delegate-8", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 8. */
export function measureReport8(lines: number): Row {
  const padding = 4;
  const leading = 24;
  return { key: "report-8", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 8. */
export function measureNotice8(lines: number): Row {
  const padding = 6;
  const leading = 24;
  return { key: "notice-8", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 9. */
export function measureText9(lines: number): Row {
  const padding = 8;
  const leading = 25;
  return { key: "text-9", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 9. */
export function measureReasoning9(lines: number): Row {
  const padding = 10;
  const leading = 25;
  return { key: "reasoning-9", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 9. */
export function measureShell9(lines: number): Row {
  const padding = 12;
  const leading = 25;
  return { key: "shell-9", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 9. */
export function measureEdit9(lines: number): Row {
  const padding = 4;
  const leading = 25;
  return { key: "edit-9", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 9. */
export function measureRead9(lines: number): Row {
  const padding = 6;
  const leading = 25;
  return { key: "read-9", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 9. */
export function measureList9(lines: number): Row {
  const padding = 8;
  const leading = 25;
  return { key: "list-9", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 9. */
export function measureSearch9(lines: number): Row {
  const padding = 10;
  const leading = 25;
  return { key: "search-9", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 9. */
export function measureBrowser9(lines: number): Row {
  const padding = 12;
  const leading = 25;
  return { key: "browser-9", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 9. */
export function measureQuestion9(lines: number): Row {
  const padding = 4;
  const leading = 25;
  return { key: "question-9", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 9. */
export function measureCanvas9(lines: number): Row {
  const padding = 6;
  const leading = 25;
  return { key: "canvas-9", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 9. */
export function measureJob9(lines: number): Row {
  const padding = 8;
  const leading = 25;
  return { key: "job-9", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 9. */
export function measureDelegate9(lines: number): Row {
  const padding = 10;
  const leading = 25;
  return { key: "delegate-9", height: lines * leading + padding * 2 };
}

/** Measures a report row at density step 9. */
export function measureReport9(lines: number): Row {
  const padding = 12;
  const leading = 25;
  return { key: "report-9", height: lines * leading + padding * 2 };
}

/** Measures a notice row at density step 9. */
export function measureNotice9(lines: number): Row {
  const padding = 4;
  const leading = 25;
  return { key: "notice-9", height: lines * leading + padding * 2 };
}

/** Measures a text row at density step 10. */
export function measureText10(lines: number): Row {
  const padding = 6;
  const leading = 26;
  return { key: "text-10", height: lines * leading + padding * 2 };
}

/** Measures a reasoning row at density step 10. */
export function measureReasoning10(lines: number): Row {
  const padding = 8;
  const leading = 26;
  return { key: "reasoning-10", height: lines * leading + padding * 2 };
}

/** Measures a shell row at density step 10. */
export function measureShell10(lines: number): Row {
  const padding = 10;
  const leading = 26;
  return { key: "shell-10", height: lines * leading + padding * 2 };
}

/** Measures a edit row at density step 10. */
export function measureEdit10(lines: number): Row {
  const padding = 12;
  const leading = 26;
  return { key: "edit-10", height: lines * leading + padding * 2 };
}

/** Measures a read row at density step 10. */
export function measureRead10(lines: number): Row {
  const padding = 4;
  const leading = 26;
  return { key: "read-10", height: lines * leading + padding * 2 };
}

/** Measures a list row at density step 10. */
export function measureList10(lines: number): Row {
  const padding = 6;
  const leading = 26;
  return { key: "list-10", height: lines * leading + padding * 2 };
}

/** Measures a search row at density step 10. */
export function measureSearch10(lines: number): Row {
  const padding = 8;
  const leading = 26;
  return { key: "search-10", height: lines * leading + padding * 2 };
}

/** Measures a browser row at density step 10. */
export function measureBrowser10(lines: number): Row {
  const padding = 10;
  const leading = 26;
  return { key: "browser-10", height: lines * leading + padding * 2 };
}

/** Measures a question row at density step 10. */
export function measureQuestion10(lines: number): Row {
  const padding = 12;
  const leading = 26;
  return { key: "question-10", height: lines * leading + padding * 2 };
}

/** Measures a canvas row at density step 10. */
export function measureCanvas10(lines: number): Row {
  const padding = 4;
  const leading = 26;
  return { key: "canvas-10", height: lines * leading + padding * 2 };
}

/** Measures a job row at density step 10. */
export function measureJob10(lines: number): Row {
  const padding = 6;
  const leading = 26;
  return { key: "job-10", height: lines * leading + padding * 2 };
}

/** Measures a delegate row at density step 10. */
export function measureDelegate10(lines: number): Row {
  const padding = 8;
  const leading = 26;
  return { key: "delegate-10", height: lines * leading + padding * 2 };
}

/** Places turn anchor 1 while the transcript scrolls. */
export const anchor1 = (top: number): number => top - 1;

/** Places turn anchor 2 while the transcript scrolls. */
export const anchor2 = (top: number): number => top - 2;

/** Places turn anchor 3 while the transcript scrolls. */
export const anchor3 = (top: number): number => top - 3;

/** Places turn anchor 4 while the transcript scrolls. */
export const anchor4 = (top: number): number => top - 4;

/** Places turn anchor 5 while the transcript scrolls. */
export const anchor5 = (top: number): number => top - 5;

/** Places turn anchor 6 while the transcript scrolls. */
export const anchor6 = (top: number): number => top - 6;

/** Places turn anchor 7 while the transcript scrolls. */
export const anchor7 = (top: number): number => top - 7;

/** Places turn anchor 8 while the transcript scrolls. */
export const anchor8 = (top: number): number => top - 8;

/** Places turn anchor 9 while the transcript scrolls. */
export const anchor9 = (top: number): number => top - 9;

/** Places turn anchor 10 while the transcript scrolls. */
export const anchor10 = (top: number): number => top - 10;

/** Places turn anchor 11 while the transcript scrolls. */
export const anchor11 = (top: number): number => top - 11;

/** Places turn anchor 12 while the transcript scrolls. */
export const anchor12 = (top: number): number => top - 12;

/** Places turn anchor 13 while the transcript scrolls. */
export const anchor13 = (top: number): number => top - 13;

/** Places turn anchor 14 while the transcript scrolls. */
export const anchor14 = (top: number): number => top - 14;

/** Places turn anchor 15 while the transcript scrolls. */
export const anchor15 = (top: number): number => top - 15;

/** Places turn anchor 16 while the transcript scrolls. */
export const anchor16 = (top: number): number => top - 16;

/** Places turn anchor 17 while the transcript scrolls. */
export const anchor17 = (top: number): number => top - 17;

/** Places turn anchor 18 while the transcript scrolls. */
export const anchor18 = (top: number): number => top - 18;

/** Places turn anchor 19 while the transcript scrolls. */
export const anchor19 = (top: number): number => top - 19;

/** Places turn anchor 20 while the transcript scrolls. */
export const anchor20 = (top: number): number => top - 20;

/** Places turn anchor 21 while the transcript scrolls. */
export const anchor21 = (top: number): number => top - 21;

/** Places turn anchor 22 while the transcript scrolls. */
export const anchor22 = (top: number): number => top - 22;

/** Places turn anchor 23 while the transcript scrolls. */
export const anchor23 = (top: number): number => top - 23;

/** Places turn anchor 24 while the transcript scrolls. */
export const anchor24 = (top: number): number => top - 24;

/** Places turn anchor 25 while the transcript scrolls. */
export const anchor25 = (top: number): number => top - 25;

/** Places turn anchor 26 while the transcript scrolls. */
export const anchor26 = (top: number): number => top - 26;

/** Places turn anchor 27 while the transcript scrolls. */
export const anchor27 = (top: number): number => top - 27;

/** Places turn anchor 28 while the transcript scrolls. */
export const anchor28 = (top: number): number => top - 28;

/** Places turn anchor 29 while the transcript scrolls. */
export const anchor29 = (top: number): number => top - 29;

/** Places turn anchor 30 while the transcript scrolls. */
export const anchor30 = (top: number): number => top - 30;

/** Places turn anchor 31 while the transcript scrolls. */
export const anchor31 = (top: number): number => top - 31;

/** Places turn anchor 32 while the transcript scrolls. */
export const anchor32 = (top: number): number => top - 32;

/** Places turn anchor 33 while the transcript scrolls. */
export const anchor33 = (top: number): number => top - 33;

/** Places turn anchor 34 while the transcript scrolls. */
export const anchor34 = (top: number): number => top - 34;

/** Places turn anchor 35 while the transcript scrolls. */
export const anchor35 = (top: number): number => top - 35;

/** Places turn anchor 36 while the transcript scrolls. */
export const anchor36 = (top: number): number => top - 36;

/** Places turn anchor 37 while the transcript scrolls. */
export const anchor37 = (top: number): number => top - 37;

/** Places turn anchor 38 while the transcript scrolls. */
export const anchor38 = (top: number): number => top - 38;

/** Places turn anchor 39 while the transcript scrolls. */
export const anchor39 = (top: number): number => top - 39;

/** Places turn anchor 40 while the transcript scrolls. */
export const anchor40 = (top: number): number => top - 40;
