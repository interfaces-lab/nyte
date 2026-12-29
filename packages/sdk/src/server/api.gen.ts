// Generated from server/schema.json. Run `pnpm --dir packages/sdk generate`.

export type AbsPath = string;
export interface ActivityAct {
  action?: string;
  answers?: string[][];
  dismiss?: boolean;
  text?: string;
  days?: number;
}
export interface ActivityAction {
  id: string;
  label: string;
}
export type ActivityKind = "permission" | "question" | "auth" | "secret";
export interface ActivityListed {
  records: ActivityRecord[];
}
export interface ActivityOption {
  label: string;
  description?: string;
}
export interface ActivityQuestion {
  header?: string;
  question: string;
  options?: ActivityOption[];
  multiple?: boolean;
}
export interface ActivityRecord {
  id: string;
  app: string;
  state: ActivityState;
  kind?: ActivityKind;
  title?: string;
  msg?: string;
  progress?: number;
  chat?: IdChat;
  run?: IdRun;
  actions?: ActivityAction[];
  questions?: ActivityQuestion[];
  late?: boolean;
  url?: string;
}
export type ActivityState = "idle" | "working" | "done" | "blocked" | "error";
export type ApiCode = "bad_request" | "denied" | "not_found" | "conflict" | "ended" | "canceled" | "invalid" | "id_in_use" | "last_pane" | "place_refused" | "invalid_sizes" | "already_open" | "internal";
export type ApiCursor = string;
export interface ApiError {
  code: ApiCode;
  message: string;
}
export type ApiJSON = unknown;
export type ApiJSONObject = { [k: string]: unknown };
export type AppFate = "resumes" | "waits" | "fails" | "stops";
export interface AppMemory {
  footprint?: number;
  budget: number;
  go_heap: number;
  go_held: number;
  sqlite: number;
  sqlite_peak: number;
  sqlite_limit: number;
  connections: number;
  goroutines: number;
  calls: { [k: string]: number };
  subscribers: { [k: string]: number };
  terminals: number;
  screens?: number;
  logs?: number;
}
export interface AppWork {
  runs: AppWorkRun[];
  terminals: AppWorkTerminal[];
  subagents?: AppWorkSubagent[];
  documents?: AppWorkDocument[];
  debugging?: AppWorkDebug[];
}
export interface AppWorkDebug {
  session: string;
  target: string;
  folder: string;
  chat?: IdChat;
}
export interface AppWorkDocument {
  path: string;
}
export interface AppWorkRun {
  id: IdRun;
  chat: IdChat;
  title: string;
  archived?: boolean;
  status: StoreRunStatus;
  model?: StoreModel;
  external?: boolean;
  calling?: boolean;
  waiting?: boolean;
  fate: AppFate;
}
export interface AppWorkSubagent {
  chat: IdChat;
  name: string;
}
export interface AppWorkTerminal {
  id: IdTerminal;
  name: string;
  chat?: IdChat;
  resumes?: boolean;
}
export interface CanvasCanvases {
  canvases: CanvasView[];
  drafts?: CanvasDraftView[];
  islands?: CanvasIslandView[];
}
export interface CanvasClientRenderParams {
  chat: IdChat;
  run: IdRun;
  call: string;
  title: string;
  code: string;
  runtime: number;
  height?: number;
  canvas: string;
  state?: ApiJSONObject;
}
export interface CanvasClientRenderResult {
  errors?: string[];
  height?: number;
  findings?: CanvasLayoutFinding[];
}
export interface CanvasDraftView {
  run: IdRun;
  call: string;
  canvas?: string;
  title?: string;
  code: string;
  runtime: number;
  height?: number;
  state?: ApiJSONObject;
}
export interface CanvasDrawn {
  canvas: string;
  version: number;
  latest: number;
  call: string;
  title: string;
  runtime: number;
  height?: number;
  error?: string;
  code: string;
  state?: ApiJSONObject;
}
export interface CanvasIslandView {
  run: IdRun;
  item: string;
  index: number;
  complete?: boolean;
  code?: string;
  runtime?: number;
  errors?: string[];
}
export interface CanvasLayoutFinding {
  rule: string;
  component: string;
  at?: string;
  measured: number;
  floor: number;
  message: string;
  fix: string;
  widths: number[];
}
export interface CanvasRenderParams {
  chat: IdChat;
  run: IdRun;
  call: string;
  title: string;
  source: string;
  files?: { [k: string]: string };
  height?: number;
  canvas?: string;
}
export interface CanvasRenderResult {
  canvas?: string;
  version?: number;
  errors?: string[];
  findings?: CanvasLayoutFinding[];
}
export interface CanvasReportParams {
  chat: IdChat;
  canvas: string;
  version: number;
  height?: number;
  error?: string;
}
export interface CanvasStateParams {
  chat: IdChat;
  canvas: string;
  version: number;
  state: ApiJSONObject;
}
export interface CanvasView {
  canvas: string;
  version: number;
  latest: number;
  call: string;
  title: string;
  runtime: number;
  height?: number;
  error?: string;
}
export type CapabilitiesAction = "open" | "navigate" | "close" | "pages" | "snapshot" | "click" | "type" | "press" | "scroll" | "wait" | "console" | "capture" | "evaluate" | "dialog" | "steps";
export interface ChatsActivity {
  kind: ChatsActivityKind;
  name?: string;
  label?: string;
  tool?: ChatsToolView;
  input?: ApiJSONObject;
}
export type ChatsActivityKind = "thinking" | "writing" | "tool";
export interface ChatsAttachment {
  path: string;
}
export interface ChatsBranch {
  prev?: IdEntry;
  next?: IdEntry;
  index: number;
  count: number;
}
export interface ChatsCallView {
  id: string;
  name: string;
  label: string;
  tool?: ChatsToolView;
  input?: ApiJSONObject;
  outcome?: ChatsOutcome;
  text?: string;
  child?: IdChat;
  created_at: string;
}
export interface ChatsCard {
  files: StoreChangedFile[];
  more?: number;
  added: number;
  removed: number;
  before?: string;
  after?: string;
}
export interface ChatsChange {
  read_through: StoreSequence;
  sequence?: StoreSequence;
  chat: ChatsChatHeader;
  head?: IdEntry;
  turns: ChatsTurn[];
  runs: ChatsRunView[];
  earlier?: IdEntry;
  inbox: StoreItem[];
  waiting?: number;
  waiting_ids?: IdEntry[];
  live?: ChatsLive;
  withdrawn?: ChatsWithdrawn[];
}
export interface ChatsChatHeader {
  id: IdChat;
  title: string;
  folder?: string;
  model?: StoreModel;
  thinking?: StoreThinking;
  held: boolean;
  archived?: boolean;
  parent?: StoreParent;
  context?: number;
  tools?: ChatsToolKind[];
}
export type ChatsCompared = "start" | "earlier" | "none";
export interface ChatsEdit {
  path: string;
  status: ChatsEditStatus;
  added: number;
  removed: number;
  old?: string;
  new?: string;
}
export type ChatsEditStatus = "added" | "modified" | "deleted";
export interface ChatsEditView {
  path: string;
  status: ChatsEditStatus;
  added: number;
  removed: number;
  old?: string;
  new?: string;
}
export interface ChatsEntry {
  id: IdEntry;
  number: number;
  parent?: IdEntry;
  run: IdRun;
  created_at: string;
  message: ChatsMessage;
}
export type ChatsFindingStatus = "new" | "present";
export interface ChatsListChange {
  pinned?: ChatsRow[];
  chats: ChatsRow[];
  more?: boolean;
}
export interface ChatsLive {
  run: IdRun;
  items: ChatsLiveItem[];
}
export interface ChatsLiveItem {
  id: string;
  kind: ChatsLiveKind;
  offset?: number;
  text: string;
  name?: string;
  label?: string;
  tool?: ChatsToolView;
  input?: ApiJSONObject;
  child?: IdChat;
  calls?: ChatsCallView[];
}
export type ChatsLiveKind = "text" | "thinking" | "tool" | "tool_input" | "retry" | "compaction";
export interface ChatsMark {
  sequence: StoreSequence;
  chat: IdChat;
}
export interface ChatsMessage {
  child?: IdChat;
  role: ChatsRole;
  parts: ChatsPart[];
  call?: string;
  name?: string;
  outcome?: ChatsOutcome;
  edits?: ChatsEdit[];
  more_edits?: number;
  from?: IdChat;
  end?: StoreEnd;
  job?: StoreJob;
  answers?: StoreAnswers;
  sent_by?: StoreSender;
  usage?: StoreUsage;
  calls?: ChatsNestedCall[];
  more_calls?: number;
  spans?: ChatsSpan[];
}
export interface ChatsNestedCall {
  id: string;
  name: string;
  input?: ApiJSONObject;
  outcome: ChatsOutcome;
  text?: string;
  child?: IdChat;
  at: string;
}
export interface ChatsNode {
  id: IdEntry;
  parent?: IdEntry;
  role: ChatsRole;
  label: string;
  on_path?: boolean;
}
export interface ChatsObservation {
  state: ChatsObservationState;
  reason?: string;
  at: string;
  changed: number;
  edited?: number;
  scopes: ChatsObservedScope[];
  findings: ChatsObservedFinding[];
  more?: number;
  counts: ChatsObservedCounts;
  answer?: ChatsObservedAnswer;
}
export type ChatsObservationState = "clean" | "findings" | "unfinished" | "unavailable";
export interface ChatsObservedAnswer {
  state: string;
  provider?: string;
  checked?: string;
  unchecked?: ChatsObservedUnchecked[];
  reason?: string;
  declared?: string;
}
export interface ChatsObservedCounts {
  new: number;
  present: number;
  unchanged: number;
  fixed: number;
}
export interface ChatsObservedFinding {
  path: string;
  line: number;
  column: number;
  text?: string;
  code?: string;
  source?: string;
  message: string;
  checkers: string[];
  scope: string;
  status: ChatsFindingStatus;
}
export interface ChatsObservedScope {
  path: string;
  compared: ChatsCompared;
}
export interface ChatsObservedUnchecked {
  what: string;
  why: string;
}
export type ChatsOutcome = "ok" | "error" | "unknown" | "stopped";
export interface ChatsPart {
  type: ChatsPartType;
  text?: string;
  id?: string;
  name?: string;
  input?: ApiJSONObject;
  signature?: string;
  path?: string;
  mime?: string;
  size?: number;
}
export type ChatsPartType = "text" | "thinking" | "tool_call" | "file";
export interface ChatsReply {
  created_at: string;
  sequence?: StoreSequence;
  id: IdEntry;
  text: string;
  clipped?: number;
}
export interface ChatsRetry {
  attempt: number;
  until: string;
  reason: string;
}
export type ChatsRole = "user" | "assistant" | "tool" | "compaction";
export interface ChatsRow {
  created_at: string;
  pinned?: boolean;
  id: IdChat;
  title: string;
  folder?: string;
  project?: string;
  parent?: IdChat;
  updated_at: string;
  sequence: StoreSequence;
  status?: StoreRunStatus;
  waiting?: number;
  archived?: boolean;
  settled?: boolean;
  unread?: boolean;
  side?: boolean;
  retrying?: boolean;
  tools?: ChatsToolKind[];
  model?: StoreModel;
  started_at?: string;
  error?: string;
  failure?: StoreFailure;
  new?: boolean;
  last_failed?: IdRun;
  activity?: ChatsActivity;
}
export interface ChatsRunView {
  id: IdRun;
  status?: StoreRunStatus;
  error?: string;
  failure?: StoreFailure;
  created_at: string;
  ended_at?: string;
  before?: string;
  after?: string;
  changes?: ChatsCard;
  usage?: StoreUsage;
  resets_at?: string;
  partial?: boolean;
  waiting?: ChatsWaiting;
  retry?: ChatsRetry;
  steers_free?: boolean;
  observation?: ChatsObservation;
}
export interface ChatsSpan {
  part: number;
  start: string;
  end: string;
}
export interface ChatsStep {
  child?: IdChat;
  created_at: string;
  started_at?: string;
  ended_at?: string;
  sequence?: StoreSequence;
  key: string;
  entry: IdEntry;
  kind: ChatsStepKind;
  text?: string;
  clipped?: number;
  name?: string;
  label?: string;
  tool?: ChatsToolView;
  input?: ApiJSONObject;
  result?: IdEntry;
  outcome?: ChatsOutcome;
  edits?: ChatsEditView[];
  more_edits?: number;
  calls?: ChatsCallView[];
  more_calls?: number;
  images?: StoreFile[];
}
export type ChatsStepKind = "text" | "thinking" | "tool" | "compaction";
export type ChatsToolKind = "read" | "list" | "search" | "edit" | "shell" | "fetch" | "browse" | "render" | "ask" | "delegate" | "script" | "other";
export interface ChatsToolView {
  kind: ChatsToolKind;
  title?: string;
  extension?: string;
}
export interface ChatsTree {
  head?: IdEntry;
  nodes: ChatsNode[];
}
export interface ChatsTurn {
  files?: StoreFile[];
  created_at: string;
  sequence: StoreSequence;
  id: IdEntry;
  run: IdRun;
  from?: IdChat;
  end?: StoreEnd;
  job?: StoreJob;
  answers?: StoreAnswers;
  sent_by?: StoreSender;
  text?: string;
  clipped?: number;
  branch?: ChatsBranch;
  work: ChatsWork;
  answer?: ChatsReply;
  steps: ChatsStep[];
  earlier_steps?: string;
}
export interface ChatsTurns {
  head?: IdEntry;
  turns: ChatsTurn[];
  runs: ChatsRunView[];
  earlier?: IdEntry;
}
export interface ChatsUsageChat {
  id: IdChat;
  title: string;
  folder?: string;
  project?: string;
}
export interface ChatsUsageEntry {
  day: string;
  chat: IdChat;
  model: StoreModel;
  usage: StoreUsage;
}
export interface ChatsUsageList {
  entries: ChatsUsageEntry[];
  chats: ChatsUsageChat[];
  first?: string;
}
export type ChatsWaitKind = "owner" | "subagent";
export interface ChatsWaiting {
  on: ChatsWaitKind;
  chat?: IdChat;
  title?: string;
}
export interface ChatsWithdrawn {
  id: IdEntry;
  text: string;
  files?: StoreFile[];
}
export interface ChatsWork {
  steps?: number;
  calls?: number;
  failed?: number;
  last?: string;
  compacted?: boolean;
}
export interface ChatsWorkChange {
  head?: IdEntry;
  steps: ChatsStep[];
  earlier?: string;
  live?: ChatsLive;
}
export interface ChatsWrite {
  path: string;
  old_text?: string;
  new_text?: string;
}
export interface CodeAction {
  kind?: string;
  title: string;
  disabled?: string;
  fixes?: string;
  inputs?: CodeInput[];
}
export interface CodeAnswer {
  state: CodeState;
  provider?: string;
  checked?: string;
  unchecked?: CodeUnchecked[];
  reason?: string;
  declared?: string;
  untrusted?: string;
}
export interface CodeCall {
  path: string;
  line: number;
  column: number;
  text: string;
  name: string;
  kind: string;
  container?: string;
}
export interface CodeChange {
  path: string;
  edits: number;
  operation?: string;
  diff?: string;
}
export interface CodeChecker {
  name: string;
  files: number;
}
export interface CodeCounts {
  errors: number;
  warnings: number;
  information: number;
  hints: number;
}
export interface CodeDeclaration {
  path: string;
  line: number;
  column: number;
  text: string;
  name: string;
  kind: string;
  container?: string;
  end_line?: number;
  end_column?: number;
  detail?: string;
  begins: number;
  code: string;
  uses?: CodeUse[];
  unchecked?: CodeUnchecked[];
}
export interface CodeDeclares {
  name: string;
  files: number;
  not_run?: string;
}
export interface CodeDiagnostic {
  path: string;
  line: number;
  column: number;
  text: string;
  severity: CodeSeverity;
  code?: string;
  source?: string;
  message: string;
  checkers: string[];
}
export interface CodeInput {
  name: string;
  description?: string;
  kind?: string;
  required?: boolean;
  default?: string;
  options?: string[];
  error?: string;
}
export interface CodeLocation {
  path: string;
  line: number;
  column: number;
  text: string;
}
export interface CodeProvider {
  name: string;
  state: LanguageState;
  root?: string;
  message?: string;
  files?: number;
  offers?: string[];
  lacks?: string[];
}
export interface CodeReference {
  path: string;
  line: number;
  column: number;
  text: string;
  declaration?: boolean;
  twin?: boolean;
}
export type CodeSeverity = "error" | "warning" | "information" | "hint";
export interface CodeSite {
  path: string;
  line: number;
  column: number;
  text: string;
}
export type CodeState = "complete" | "partial" | "unavailable";
export interface CodeSymbol {
  path: string;
  line: number;
  column: number;
  text: string;
  name: string;
  kind: string;
  container?: string;
  end_line?: number;
  end_column?: number;
  detail?: string;
}
export interface CodeUnchecked {
  what: string;
  why: string;
  files?: string[];
}
export interface CodeUpgrade {
  path: string;
  line: number;
  column: number;
  text: string;
  module: string;
  version: string;
  latest: string;
}
export interface CodeUse {
  line: number;
  column: number;
  of: number[];
}
export interface CodeVulnerability {
  id: string;
  aliases?: string[];
  summary?: string;
  module: string;
  version: string;
  fixed?: string;
  reach: string;
  calls?: string;
  at?: CodeSite;
}
export interface DebugBreakpoint {
  path: string;
  line: number;
  condition?: string;
  hits?: number;
  log?: string;
  bound: boolean;
  moved?: number;
  message?: string;
}
export interface DebugBuild {
  version: string;
  url: string;
  size: number;
  installed: boolean;
}
export interface DebugEnd {
  why: DebugWhy;
  code?: number;
  message?: string;
}
export interface DebugExceptions {
  filter: string;
  label?: string;
  description?: string;
  stops: boolean;
}
export interface DebugFrame {
  index: number;
  function: string;
  path?: string;
  line?: number;
  library?: boolean;
}
export interface DebugHit {
  path: string;
  line: number;
  text: string;
  cut?: number;
}
export interface DebugPrinted {
  from: number;
  next: number;
  text: string;
}
export interface DebugRow {
  name: string;
  files?: string[];
  state: string;
  message?: string;
  launches: string[];
  program?: string;
  build?: DebugBuild;
}
export interface DebugSession {
  id: string;
  status: DebugStatus;
  adapter: string;
  kind: string;
  target: string;
  folder: string;
  chat?: IdChat;
  stop?: DebugStop;
  end?: DebugEnd;
  breakpoints?: DebugBreakpoint[];
  output?: string;
  logged?: DebugHit[];
  logged_cut?: number;
  printed?: DebugPrinted;
}
export type DebugStatus = "starting" | "running" | "stopped" | "ended";
export interface DebugStop {
  number?: number;
  reason: string;
  message?: string;
  path?: string;
  line?: number;
  unwound?: boolean;
  function?: string;
  text?: string;
  thread?: number;
  child?: string;
  waiting?: number;
  frames: DebugFrame[];
  above?: number;
  more?: number;
  locals: DebugVariable[];
  locals_cut?: number;
}
export interface DebugThread {
  id: number;
  name: string;
  status: DebugStatus;
  current?: boolean;
  reason?: string;
  frames?: DebugFrame[];
  above?: number;
  more?: number;
}
export interface DebugValue {
  expression: string;
  type?: string;
  value?: string;
  cut?: number;
  ref?: number;
  error?: string;
}
export interface DebugVariable {
  name: string;
  type?: string;
  value: string;
  cut?: number;
  ref?: number;
}
export type DebugWhy = "exited" | "asked" | "stopped" | "timeout" | "idle" | "run_ended" | "server_stopped" | "refused" | "failed";
export interface DesksBench {
  folder: string;
  tabs: DesksBenchTab[];
  layout?: DesksLayout;
}
export interface DesksBenchTab {
  id: string;
  kind: string;
  slot?: string;
  refs?: DesksRefs;
  state?: ApiJSONObject;
}
export type DesksContent = {
  chat?: string;
  draft?: string;
  kind: "chat" | "draft";
  started_at?: number;
} | string;
export interface DesksDesk {
  id: string;
  label: string;
  revision: number;
  tabs: DesksTab[];
  benches: DesksBench[];
}
export interface DesksDeskList {
  desks: DesksDesk[];
}
export type DesksEdge = "start" | "end" | "top" | "bottom";
export interface DesksLayout {
  root: DesksNode;
  zoom?: string;
}
export interface DesksNewPane {
  id: string;
  content: DesksContent;
}
export interface DesksNode {
  active?: string;
  children?: ({
    collapsed?: boolean;
    node: DesksNode;
    size: number | {
      px: number;
    };
  })[];
  content?: {
    chat?: string;
    draft?: string;
    kind: "chat" | "draft";
    started_at?: number;
  } | string;
  direction?: "row" | "column";
  id: string;
  kind: "pane" | "stack" | "split";
  panes?: DesksNode[];
}
export interface DesksOp {
  kind: DesksOpKind;
  tab?: string;
  new_tab?: DesksTab;
  index?: number;
  preview?: boolean;
  layout?: DesksTarget;
  pane?: string;
  new_pane?: DesksNewPane;
  place?: DesksPlace;
  content?: DesksContent;
  split?: string;
  sizes?: DesksSize[];
  node?: string;
  collapsed?: boolean;
  folder?: string;
  bench_tab?: DesksBenchTab;
  bench?: DesksBench;
  patch?: DesksPatch;
}
export type DesksOpKind = "tab.open" | "tab.close" | "tab.move" | "tab.set" | "pane.open" | "pane.move" | "pane.close" | "pane.replace" | "pane.reorder" | "pane.activate" | "pane.resize" | "pane.zoom" | "pane.collapse" | "bench.open" | "bench.add" | "bench.close" | "bench.set";
export interface DesksPatch {
  state: ApiJSONObject;
}
export interface DesksPlace {
  kind: DesksPlaceKind;
  target: string;
  edge?: DesksEdge;
  size?: DesksSize;
  index?: number;
  split?: string;
  stack?: string;
}
export type DesksPlaceKind = "beside" | "into";
export interface DesksRefs {
  chat?: IdChat;
  terminal?: IdTerminal;
}
export interface DesksShown {
  layout: DesksTarget;
  pane: string;
  content: DesksContent;
}
export type DesksSize = number | {
  px: number;
};
export interface DesksTab {
  id: string;
  preview: boolean;
  layout: DesksLayout;
}
export interface DesksTarget {
  tab?: string;
  bench?: string;
}
export interface ExtensionsCommand {
  name: string;
  description: string;
  hint?: string;
  takes_text?: boolean;
  options?: ExtensionsCommandOption[];
}
export interface ExtensionsCommandOption {
  value: string;
  label: string;
  description?: string;
}
export type ExtensionsExecutionMode = "parallel" | "sequential";
export type ExtensionsExposure = "model" | "code";
export interface ExtensionsImage {
  data: string;
  name?: string;
}
export interface ExtensionsListed {
  name: string;
  description: string;
  hint?: string;
  takes_text?: boolean;
  options?: ExtensionsCommandOption[];
  completes?: boolean;
  source: string;
}
export type ExtensionsMCPExposure = "direct" | "codemode";
export type ExtensionsMCPName = string;
export interface ExtensionsMCPServer {
  name: ExtensionsMCPName;
  command?: string;
  args?: string[];
  env?: { [k: string]: string };
  cwd?: string;
  url?: string;
  headers?: { [k: string]: string };
  disabled?: boolean;
  exposure?: ExtensionsMCPExposure;
}
export type ExtensionsMCPState = "starting" | "connected" | "needs_sign_in" | "failed" | "off";
export interface ExtensionsMCPView {
  name: ExtensionsMCPName;
  command?: string;
  args?: string[];
  env?: { [k: string]: string };
  cwd?: string;
  url?: string;
  headers?: { [k: string]: string };
  disabled?: boolean;
  exposure?: ExtensionsMCPExposure;
  state: ExtensionsMCPState;
  error?: string;
  tools: string[];
  signed_in?: boolean;
}
export interface ExtensionsManifest {
  name: ExtensionsName;
  title?: string;
  version?: string;
  description?: string;
  tools?: ExtensionsTool[];
  commands?: ExtensionsCommand[];
  settings?: SettingsDeclaration[];
  settings_sections?: SettingsSection[];
  prompts?: ExtensionsPrompt[];
  skills?: string[];
}
export type ExtensionsName = string;
export interface ExtensionsPrompt {
  id: string;
  order: number;
  text: string;
}
export interface ExtensionsRegistered {
  settings: { [k: string]: ApiJSON };
}
export interface ExtensionsTool {
  name: string;
  title?: string;
  description: string;
  input: ApiJSONObject;
  kind?: ChatsToolKind;
  subject?: string;
  extension?: string;
  exposure?: ExtensionsExposure;
  execution_mode?: ExtensionsExecutionMode;
  streams_input?: boolean;
}
export interface FrameCancel {
  type: "cancel";
  id: string;
}
export interface FrameEvent {
  type: "event";
  id: string;
  event: ApiJSONObject;
}
export interface FrameRequest {
  type: "request";
  id: string;
  method: string;
  params?: ApiJSONObject;
}
export interface FrameResponse {
  type: "response";
  id: string;
  result?: ApiJSONObject;
  error?: ApiError;
}
export type IdChat = string;
export type IdEntry = string;
export type IdPush = string;
export type IdRun = string;
export type IdTerminal = string;
export type IdWorkspace = string;
export interface ImportsFailed {
  provider: string;
  id: string;
  message: string;
}
export interface ImportsMade {
  provider: string;
  id: string;
  chat: IdChat;
}
export interface ImportsNamed {
  provider: string;
  id: string;
}
export interface ImportsSaid {
  at: number;
  role: ChatsRole;
  parts: ChatsPart[];
  call?: string;
  outcome?: ChatsOutcome;
}
export interface ImportsSession {
  provider: string;
  id: string;
  folder: string;
  title: string;
  updated_at: number;
  continuable: boolean;
}
export type LanguageCoverage = "complete" | "partial" | "unavailable";
export type LanguageKind = "server" | "linter" | "formatter";
export interface LanguageOff {
  why: string;
  folder?: string;
}
export interface LanguageProgress {
  title: string;
  message?: string;
  percentage?: number;
  done?: boolean;
}
export type LanguageState = "starting" | "ready" | "failed" | "missing" | "untrusted";
export interface LanguageStatus {
  name: string;
  kind?: LanguageKind;
  root: string;
  state: LanguageState;
  message?: string;
  untrusted?: string;
  progress?: LanguageProgress;
  declared?: string;
  config?: string;
}
export interface LanguageUse {
  path: string;
  line: number;
  column: number;
  text: string;
}
export interface ModelsAccount {
  id: string;
  label: string;
  method: string;
  active?: boolean;
}
export interface ModelsCost {
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
  tiers?: ModelsCostTier[];
}
export interface ModelsCostTier {
  input_tokens_above: number;
  input: number;
  output: number;
  cache_read: number;
  cache_write: number;
}
export type ModelsKind = "api" | "harness" | "acp";
export interface ModelsLimits {
  plan?: string;
  windows: ModelsWindow[];
  observed_at: number;
}
export type ModelsMode = "fast" | "daybreak" | "ultracode";
export interface ModelsModel {
  id: string;
  name: string;
  context_window?: number;
  max_tokens?: number;
  images?: boolean;
  thinking?: StoreThinking[];
  default_thinking?: StoreThinking;
  modes?: ModelsMode[];
  steer?: boolean;
  cost?: ModelsCost;
  status?: string;
}
export interface ModelsOption {
  id: string;
  label: string;
}
export interface ModelsProblem {
  provider?: string;
  message: string;
}
export interface ModelsProvider {
  id: string;
  name: string;
  kind?: ModelsKind;
  configured: boolean;
  sign_in: ModelsSignIn[];
  accounts: ModelsAccount[];
  limits?: ModelsLimits;
  models: ModelsModel[];
  offers?: number;
  version?: string;
  update?: ModelsUpdate;
}
export interface ModelsSignIn {
  method: string;
  name: string;
  subscription?: boolean;
}
export interface ModelsStep {
  type: ModelsStepType;
  message?: string;
  url?: string;
  code?: string;
  placeholder?: string;
  secret?: boolean;
  options?: ModelsOption[];
}
export type ModelsStepType = "open" | "paste" | "choose" | "waiting" | "done" | "failed";
export interface ModelsUpdate {
  latest: string;
  command: string;
  runs?: boolean;
  state?: ModelsUpdateState;
  message?: string;
}
export type ModelsUpdateState = "waiting" | "running" | "failed";
export interface ModelsView {
  connected: boolean;
  providers: ModelsProvider[];
  problems?: ModelsProblem[];
  default: StoreDefault;
  listings: StoreListing[];
  disabled: string[];
}
export interface ModelsWindow {
  id: string;
  label: string;
  used_percent: number;
  resets_at?: number;
  window_minutes?: number;
}
export type ModelsWire = "openai-completions" | "openai-responses" | "anthropic-messages";
export interface PortsChecked {
  open: boolean;
}
export interface PortsForward {
  ticket: string;
  expires: string;
}
export interface PortsForwarded {
  port: number;
  host: string;
  device?: string;
  connections: number;
}
export interface PortsForwards {
  forwards: PortsForwarded[];
}
export interface PortsListening {
  ports: PortsPort[];
  complete: boolean;
}
export interface PortsPort {
  port: number;
  address: string;
  pid: number;
  command?: string;
}
export interface ProblemsFile {
  path: string;
  problems: ProblemsProblem[];
}
export interface ProblemsFound {
  files: ProblemsFile[];
  unchecked?: string[];
}
export interface ProblemsProblem {
  diagnostic: ApiJSONObject;
  during?: IdChat[];
  older?: boolean;
}
export interface ResourcesCatalog {
  home?: string;
  trusted: boolean;
  context_files: ResourcesContextFile[];
  skills: ResourcesSkill[];
}
export interface ResourcesContextFile {
  id: string;
  name: string;
  scope: ResourcesScope;
  path: string;
}
export interface ResourcesInstructions {
  sections: ResourcesSection[];
  system?: string;
  append?: string;
}
export type ResourcesScope = "user" | "ancestor" | "project" | "extension";
export interface ResourcesSection {
  id: string;
  order: number;
  text: string;
}
export interface ResourcesSkill {
  name: string;
  description: string;
  scope: ResourcesScope;
  path: string;
}
export interface ReviewEdit {
  start: number;
  end: number;
  at: number;
  text: string;
}
export interface ReviewFile {
  path: string;
  base?: string;
  too_large?: boolean;
  created: boolean;
  chats: IdChat[];
  version: number;
}
export interface ReviewView {
  files: ReviewFile[];
}
export type SecretsName = string;
export interface SecretsSecret {
  name: string;
  path: string;
  updated_at: string;
  expires_at?: string;
}
export interface SettingsChoice {
  value: string;
  title: string;
}
export interface SettingsDeclaration {
  id: string;
  title: string;
  description?: string;
  page?: SettingsPage;
  section?: string;
  type: SettingsType;
  default?: ApiJSON;
  choices?: SettingsChoice[];
  min?: number;
  max?: number;
}
export type SettingsIcon = "agent" | "apps" | "archive" | "at" | "atom" | "bell" | "bolt" | "book" | "box-3d" | "brackets" | "browser" | "bubble" | "bug" | "camera" | "canvas-grid" | "chart" | "circles" | "clock" | "cloud" | "code-brackets" | "command" | "computer" | "console" | "cube" | "cursor-click" | "devices" | "diff" | "eye" | "file" | "filters" | "folder" | "git" | "git-branch" | "globe" | "hourglass" | "imac" | "key" | "keyboard" | "laptop" | "layers" | "lightbulb" | "list" | "lock" | "mcp" | "moon" | "paperclip" | "pencil" | "phone" | "plan" | "ruler" | "script" | "search" | "server" | "settings" | "shield" | "skills" | "sparkle" | "square-checklist" | "star" | "test-tube" | "trending" | "user" | "user-key" | "website" | "window-app" | "writing";
export type SettingsPage = "general" | "appearance" | "chats" | "models" | "notifications" | "server";
export interface SettingsSection {
  title: string;
  icon: SettingsIcon;
}
export interface SettingsSetting {
  id: string;
  title: string;
  description?: string;
  page?: SettingsPage;
  section?: string;
  type: SettingsType;
  default?: ApiJSON;
  choices?: SettingsChoice[];
  min?: number;
  max?: number;
  source: string;
  value?: ApiJSON;
  set?: boolean;
}
export type SettingsType = "switch" | "text" | "number" | "integer" | "choice" | "multiple" | "secret";
export interface StoreAnswers {
  question: string;
}
export interface StoreChangedFile {
  path: string;
  added: number;
  removed: number;
}
export interface StoreChanges {
  files: StoreChangedFile[];
  before?: string;
  after?: string;
}
export interface StoreChat {
  id: IdChat;
  title: string;
  folder?: string;
  model?: StoreModel;
  thinking?: StoreThinking;
  head?: IdEntry;
  held: boolean;
  archived?: boolean;
  parent?: StoreParent;
  created_at: string;
  updated_at: string;
  side?: StoreSide;
}
export interface StoreCompaction {
  id: IdEntry;
  instructions?: string;
}
export interface StoreDefault {
  model?: StoreModel;
  thinking?: StoreThinking;
}
export type StoreDelivery = "steer" | "queue";
export type StoreEnd = "completed" | "stopped" | "failed";
export type StoreFailure = "rate_limit" | "auth" | "quota" | "context_window" | "overloaded" | "network" | "aborted" | "provider" | "runner";
export interface StoreFile {
  path: string;
  name: string;
  mime: string;
  size: number;
}
export interface StoreItem {
  id: IdEntry;
  delivery: StoreDelivery;
  text: string;
  clipped?: number;
  from?: IdChat;
  end?: StoreEnd;
  job?: StoreJob;
  answers?: StoreAnswers;
  sent_by?: StoreSender;
  files?: StoreFile[];
}
export interface StoreJob {
  id: IdTerminal;
  command: string;
}
export interface StoreListing {
  model: StoreModel;
  hidden?: boolean;
  starred?: boolean;
}
export interface StoreModel {
  provider: string;
  id: string;
}
export interface StoreParent {
  chat: IdChat;
  run: IdRun;
  call: string;
  background?: boolean;
}
export interface StoreRun {
  id: IdRun;
  chat: IdChat;
  input: IdEntry;
  status: StoreRunStatus;
  error?: string;
  failure?: StoreFailure;
  resets_at?: string;
  created_at: string;
  ended_at?: string;
  before?: string;
  after?: string;
  changes?: StoreChanges;
  usage?: StoreUsage;
}
export type StoreRunStatus = "queued" | "running" | "stopping" | "unresponsive" | "completed" | "failed" | "stopped";
export interface StoreSender {
  chat: IdChat;
  model?: StoreModel;
}
export type StoreSequence = string;
export interface StoreSide {
  chat: IdChat;
  entry?: IdEntry;
}
export type StoreThinking = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max" | "ultra" | "persistent";
export interface StoreUsage {
  input?: number;
  output?: number;
  cache_read?: number;
  cache_write?: number;
  cost?: number;
}
export type TailscaleAnswer = "waiting" | "paired" | "rejected" | "closed";
export type TailscaleHTTPS = "pending" | "available" | "unavailable";
export interface TailscalePairedDevice {
  key: string;
  name: string;
  login?: string;
  paired_at: string;
  connected: number;
}
export interface TailscalePairing {
  window?: TailscaleWindow;
  devices: TailscalePairedDevice[];
}
export interface TailscaleRequest {
  device: string;
  name: string;
  login?: string;
  code: string;
}
export type TailscaleState = "disabled" | "starting" | "needs_login" | "running" | "stopped";
export interface TailscaleStatus {
  enabled: boolean;
  state: TailscaleState;
  hostname: string;
  dns_name?: string;
  address?: string;
  login_name?: string;
  auth_url?: string;
  https: TailscaleHTTPS;
  error?: string;
}
export interface TailscaleWindow {
  until: string;
  requests: TailscaleRequest[];
}
export interface TerminalsExit {
  code?: number;
}
export interface TerminalsInputPart {
  text?: string;
  paste?: string;
  key?: TerminalsKey;
  wheel?: TerminalsWheel;
}
export interface TerminalsKey {
  name: string;
  mods?: TerminalsMod[];
  text?: string;
}
export interface TerminalsListed {
  cursor: ApiCursor;
  terminals: TerminalsTerminal[];
}
export type TerminalsMod = "shift" | "ctrl" | "alt" | "super";
export interface TerminalsOutput {
  offset: number;
  epoch?: number;
  data: string;
  reset?: boolean;
}
export interface TerminalsTerminal {
  id: IdTerminal;
  folder: string;
  command?: string;
  title?: string;
  chat?: IdChat;
  resume?: string[];
  epoch?: number;
  columns: number;
  rows: number;
  pid: number;
  busy: boolean;
  started_at: number;
  exit?: TerminalsExit;
}
export interface TerminalsTicket {
  ticket: string;
  expires: string;
}
export interface TerminalsTyped {
  bytes: number;
}
export interface TerminalsWheel {
  lines: number;
  column?: number;
  row?: number;
}
export interface TestsBenchmark {
  name: string;
  runs: number;
  each: string;
}
export interface TestsCapture {
  id: string;
  kind: string;
  runner: string;
  folder: string;
  command: string;
  paths?: string;
  run?: string;
  bench?: string;
  benchtime?: number;
  tree?: string;
  captured_at: string;
  file?: string;
  bytes: number;
  reader: string;
  ran: TestsEnded;
}
export interface TestsCounts {
  passed: number;
  failed: number;
  skipped: number;
}
export interface TestsCovered {
  path: string;
  covered: number;
  total: number;
  unit: string;
  missed?: TestsRange[];
}
export interface TestsDeclares {
  name: string;
  line: number;
  end: number;
  run: string;
  also?: string[];
}
export interface TestsEdge {
  name: string;
  path?: string;
  line?: number;
  value: number;
}
export interface TestsEnded {
  counts: TestsCounts;
  benchmarks?: TestsBenchmark[];
  failed?: number;
  exit: number;
  elapsed_ms: number;
}
export interface TestsFailure {
  path: string;
  line?: number;
  column?: number;
  kind: TestsKind;
  name?: string;
  suite?: string;
  message: string;
  error?: string;
  cut?: number;
}
export interface TestsFunction {
  name: string;
  path?: string;
  line?: number;
  flat: number;
  cum: number;
  inlined?: boolean;
}
export type TestsKind = "test" | "build" | "run";
export interface TestsListed {
  suite?: string;
  name: string;
  outcome: TestsOutcome;
}
export interface TestsMeasure {
  type: string;
  unit: string;
  total: number;
  sampled?: boolean;
  samples?: number;
  duration_ns?: number;
  types: string[];
}
export interface TestsNamed {
  suite?: string;
  name: string;
}
export type TestsOutcome = "passed" | "failed" | "skipped";
export interface TestsPeek {
  name: string;
  path?: string;
  line?: number;
  flat: number;
  cum: number;
  inlined?: boolean;
  callers: TestsEdge[];
  callees: TestsEdge[];
}
export interface TestsProgress {
  runner: string;
  folder: string;
  each?: boolean;
  began?: TestsNamed[];
  ended?: TestsListed[];
}
export interface TestsRange {
  line: number;
  end: number;
}
export interface TestsRun {
  runner: string;
  folder: string;
  command: string;
  paths?: string;
  wider?: TestsWider[];
  reader?: string;
  exit: number;
  stopped?: boolean;
  counts: TestsCounts;
  suites?: TestsSuite[];
  output?: string;
  cut?: number;
  elapsed_ms: number;
}
export interface TestsSource {
  name: string;
  path?: string;
  line?: number;
  flat: number;
  cum: number;
  inlined?: boolean;
  lines: TestsSourceLine[];
}
export interface TestsSourceLine {
  line: number;
  flat: number;
  cum: number;
  text: string;
}
export interface TestsSuite {
  name: string;
  counts: TestsCounts;
  cached?: boolean;
}
export interface TestsWider {
  path: string;
  ran: string;
}
export interface WorkspaceBranch {
  name: string;
  commit: string;
  upstream?: string;
}
export interface WorkspaceChange {
  cursor: ApiCursor;
  repository?: WorkspaceRepository;
  files: WorkspaceFile[];
  more?: number;
  more_staged?: number;
}
export interface WorkspaceChanged {
  path: string;
  from?: string;
  status: string;
  untracked?: boolean;
  id: string;
  binary?: boolean;
  added: number;
  removed: number;
  patch?: string;
  limit?: number;
}
export interface WorkspaceCheck {
  name: string;
  state: WorkspaceCheckState;
  url?: string;
}
export type WorkspaceCheckState = "pending" | "passed" | "failed" | "skipped";
export interface WorkspaceCommit {
  id: string;
  parents: string[];
  author: string;
  email: string;
  time: number;
  subject: string;
}
export interface WorkspaceContent {
  absent?: boolean;
  text?: string;
  base64?: string;
  binary?: boolean;
  size: number;
  version?: string;
  limit?: number;
}
export interface WorkspaceEdit {
  range?: WorkspaceSpan;
  text: string;
}
export interface WorkspaceEntries {
  files?: string[];
  ignored?: string[];
}
export interface WorkspaceFile {
  id: string;
  path: string;
  status: string;
  index?: string;
  worktree?: string;
  conflict?: string;
  from?: string;
}
export interface WorkspaceFilesChange {
  cursor: ApiCursor;
  from?: ApiCursor;
  root: string;
  files?: string[];
  ignored?: string[];
  removed?: string[];
  unreadable?: string[];
  truncated?: boolean;
  partial?: boolean;
}
export interface WorkspaceFound {
  path: string;
  matches: WorkspaceMatch[];
}
export type WorkspaceGHState = "ready" | "missing" | "signed_out" | "failed";
export interface WorkspaceGitHub {
  gh: WorkspaceGHState;
  login?: string;
  problem?: string;
  repository?: WorkspaceGitHubRepository;
  pull_request?: WorkspacePullRequest;
}
export interface WorkspaceGitHubRepository {
  owner: string;
  name: string;
  remote: string;
  url: string;
}
export interface WorkspaceHunk {
  id: string;
  text: string;
  lines?: number[];
}
export interface WorkspaceLeft {
  path: string;
  reason: string;
}
export interface WorkspaceMatch {
  line: number;
  column: number;
  length: number;
  text: string;
}
export interface WorkspaceOpened {
  id?: string;
  version: number;
  text?: string;
  from?: number;
  edits?: WorkspaceEdit[];
  path?: string;
  base?: string;
  restored?: string[];
  kept?: string;
  origin?: string;
  disk: string;
  dirty?: boolean;
  conflict?: boolean;
  unreadable?: string;
}
export type WorkspaceOpenedOutcome = "created" | "exists";
export type WorkspaceOutcome = "pushed" | "up_to_date" | "rejected" | "failed" | "unknown";
export interface WorkspacePosition {
  line: number;
  character: number;
}
export interface WorkspacePullRequest {
  number: number;
  title: string;
  url: string;
  state: WorkspacePullRequestState;
  draft?: boolean;
  head: string;
  base: string;
  checks: WorkspaceCheck[];
}
export interface WorkspacePullRequestOpened {
  outcome: WorkspaceOpenedOutcome;
  number: number;
  url: string;
  title?: string;
}
export type WorkspacePullRequestState = "open" | "closed" | "merged";
export interface WorkspacePush {
  id: IdPush;
  root: string;
  branch: string;
  remote: string;
  ref: string;
  old?: string;
  new: string;
  outcome?: WorkspaceOutcome;
  detail?: string;
}
export interface WorkspaceRange {
  start: number;
  count: number;
  commit?: string;
}
export interface WorkspaceRepository {
  root: string;
  head?: string;
  branch?: string;
  upstream?: WorkspaceUpstream;
  operation?: string;
  withheld?: string[];
}
export interface WorkspaceRevision {
  id?: string;
  version: number;
  text: string;
  path?: string;
  restored?: string[];
  kept?: string;
  origin?: string;
  disk: string;
  dirty?: boolean;
  conflict?: boolean;
  unreadable?: string;
}
export interface WorkspaceSide {
  text?: string;
  binary?: boolean;
  truncated?: boolean;
}
export interface WorkspaceSpan {
  start: WorkspacePosition;
  end: WorkspacePosition;
}
export interface WorkspaceStat {
  exists: boolean;
  folder?: boolean;
}
export interface WorkspaceUpstream {
  name: string;
  ahead: number;
  behind: number;
}
export interface WorkspacesWorkspace {
  id: IdWorkspace;
  path: string;
  name: string;
  pinned?: boolean;
  exists: boolean;
  git: boolean;
  main?: string;
  trusted: boolean;
  chats: number;
}
export interface WorkspacesWorkspaceList {
  workspaces: WorkspacesWorkspace[];
}

export interface Methods {
  "accounts.answer": {
    params: {
      id: string;
      value: string;
    };
    result: {};
  };
  "accounts.cancel": {
    params: {
      id: string;
    };
    result: {};
  };
  "accounts.login": {
    params: {
      id: string;
      provider: string;
      method: string;
      label?: string;
      browser?: string;
    };
    events: ModelsStep;
    result: {};
  };
  "accounts.remove": {
    params: {
      provider: string;
      account: string;
    };
    result: {};
  };
  "accounts.rename": {
    params: {
      provider: string;
      account: string;
      label: string;
    };
    result: {};
  };
  "accounts.select": {
    params: {
      provider: string;
      account: string;
    };
    result: {};
  };
  "activity.act": {
    params: {
      id: string;
      action?: string;
      answers?: string[][];
      dismiss?: boolean;
      text?: string;
      days?: number;
    };
    result: {};
  };
  "activity.leave": {
    params: {
      id: string;
    };
    result: {};
  };
  "activity.notify": {
    params: ActivityRecord;
    events: ActivityAct;
    result: {};
  };
  "activity.watch": {
    params: {};
    events: ActivityListed;
    result: {};
  };
  "blobs.read": {
    params: {
      name: string;
    };
    result: {
      value?: string;
      version?: string;
    };
  };
  "blobs.write": {
    params: {
      name: string;
      value?: string;
      expect?: string;
    };
    result: {
      version?: string;
    };
  };
  "browser.act": {
    params: {
      chat: IdChat;
      run: IdRun;
      action: CapabilitiesAction;
      args: ApiJSONObject;
    };
    result: {
      text: string;
      page?: string;
      image?: string;
    };
  };
  "canvas.read": {
    params: {
      chat: IdChat;
      canvas: string;
      version?: number;
    };
    result: CanvasDrawn;
  };
  "canvas.render": {
    params: CanvasRenderParams;
    result: CanvasRenderResult;
  };
  "canvas.report": {
    params: CanvasReportParams;
    result: {};
  };
  "canvas.state": {
    params: CanvasStateParams;
    result: {};
  };
  "canvas.watch": {
    params: {
      chat: IdChat;
    };
    events: CanvasCanvases;
    result: {};
  };
  "catalog.watch": {
    params: {
      folder?: string;
    };
    events: ResourcesCatalog;
    result: {};
  };
  "chats.archive": {
    params: {
      chat: IdChat;
      archived: boolean;
    };
    result: {};
  };
  "chats.changes": {
    params: {
      chat: IdChat;
    };
    result: {
      runs: IdRun[];
      before?: string;
      after?: string;
    };
  };
  "chats.compact": {
    params: {
      chat: IdChat;
      id: IdEntry;
      instructions?: string;
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "chats.create": {
    params: {
      id: IdChat;
      title?: string;
      folder?: string;
      model?: StoreModel;
      thinking?: StoreThinking;
      side_of?: IdChat;
      tools?: ChatsToolKind[];
      worktree?: {
        branch?: string;
        from?: string;
      };
    };
    result: {};
  };
  "chats.delete": {
    params: {
      chat: IdChat;
      stop?: boolean;
    };
    result: {};
  };
  "chats.edit": {
    params: {
      chat: IdChat;
      id: IdEntry;
      entry: IdEntry;
      text?: string;
      files?: ChatsAttachment[];
      model?: StoreModel;
      thinking?: StoreThinking;
    };
    result: {};
  };
  "chats.fork": {
    params: {
      chat: IdChat;
      id: IdChat;
      entry?: IdEntry;
    };
    result: {};
  };
  "chats.list": {
    params: {
      query?: string;
      before?: ChatsMark;
      parent?: IdChat;
      archived?: boolean;
      side?: boolean;
    };
    result: ChatsListChange;
  };
  "chats.mark_read": {
    params: {
      chat: IdChat;
      sequence?: StoreSequence;
    };
    result: {};
  };
  "chats.move": {
    params: {
      chat: IdChat;
      entry: IdEntry;
    };
    result: {};
  };
  "chats.read": {
    params: {
      chat: IdChat;
      full_inbox?: boolean;
      brief?: boolean;
    };
    result: ChatsChange;
  };
  "chats.send": {
    params: {
      chat: IdChat;
      id: IdEntry;
      text?: string;
      files?: ChatsAttachment[];
      delivery?: StoreDelivery;
    };
    result: {};
  };
  "chats.settle": {
    params: {
      chat: IdChat;
    };
    result: {};
  };
  "chats.title": {
    params: {
      chat: IdChat;
      title: string;
    };
    result: {
      titled: boolean;
    };
  };
  "chats.unwatched": {
    params: {
      chat: IdChat;
    };
    result: {};
  };
  "chats.update": {
    params: {
      pinned?: boolean;
      chat: IdChat;
      title?: string;
      model?: StoreModel;
      thinking?: StoreThinking;
    };
    result: {};
  };
  "chats.watch": {
    params: {
      limit?: number;
    };
    events: ChatsListChange;
    result: {};
  };
  "code.act": {
    params: {
      folder: string;
      path: string;
      line: number;
      column: number;
      end_line?: number;
      end_column?: number;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      inputs?: { [k: string]: string };
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.actions": {
    params: {
      folder: string;
      path: string;
      line: number;
      column: number;
      end_line?: number;
      end_column?: number;
      kinds?: string[];
    };
    result: {
      actions: CodeAction[];
      answer: CodeAnswer;
    };
  };
  "code.callees": {
    params: {
      folder: AbsPath;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
    };
    result: {
      callees: CodeSymbol[];
      outside?: number;
      answer: CodeAnswer;
    };
  };
  "code.callers": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      outside?: boolean;
    };
    result: {
      callers: CodeCall[];
      outside?: number;
      answer: CodeAnswer;
    };
  };
  "code.check": {
    params: {
      folder: AbsPath;
      paths?: string[];
      severity?: CodeSeverity;
    };
    result: {
      diagnostics: CodeDiagnostic[];
      counts: CodeCounts;
      checkers: CodeChecker[];
      published?: string[];
      answer: CodeAnswer;
    };
  };
  "code.definition": {
    params: {
      folder: AbsPath;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
    };
    result: {
      definitions: CodeLocation[];
      answer: CodeAnswer;
    };
  };
  "code.deps": {
    params: {
      folder: string;
      path?: string;
      what?: string[];
    };
    result: {
      manifest?: string;
      upgrades: CodeUpgrade[];
      vulnerabilities: CodeVulnerability[];
      answer: CodeAnswer;
    };
  };
  "code.extract": {
    params: {
      folder: string;
      path: string;
      line: number;
      column: number;
      end_line?: number;
      end_column?: number;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      to?: string;
      name?: string;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.fix": {
    params: {
      folder: AbsPath;
      path?: string;
      line?: number;
      column?: number;
      code?: string;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.format": {
    params: {
      folder: AbsPath;
      paths?: string[];
      plan?: boolean;
      expect?: string;
      partial?: boolean;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.generate": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      what: string;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.implement": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      interface?: string;
      type_arguments?: string[];
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.implementations": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      outside?: boolean;
    };
    result: {
      implementations: CodeSymbol[];
      outside?: number;
      answer: CodeAnswer;
    };
  };
  "code.imports": {
    params: {
      folder: AbsPath;
      paths?: string[];
      plan?: boolean;
      expect?: string;
      partial?: boolean;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.inline": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.move": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      kind?: string;
      title?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      to?: string;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.references": {
    params: {
      folder: AbsPath;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
    };
    result: {
      references: CodeReference[];
      answer: CodeAnswer;
    };
  };
  "code.rename": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      new_name: string;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      answer: CodeAnswer;
    };
  };
  "code.show": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      uses?: boolean;
    };
    result: {
      declarations: CodeDeclaration[];
      users?: CodeDeclaration[];
      answer: CodeAnswer;
    };
  };
  "code.signature": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      remove?: string[];
      order?: string[];
      add?: string[];
      results?: string[];
      unused?: boolean;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.status": {
    params: {
      folder: AbsPath;
      path?: string;
    };
    result: {
      providers: CodeProvider[];
      checkers: CodeDeclares[];
      answer: CodeAnswer;
    };
  };
  "code.subtypes": {
    params: {
      folder: string;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
      outside?: boolean;
    };
    result: {
      subtypes: CodeSymbol[];
      outside?: number;
      answer: CodeAnswer;
    };
  };
  "code.supertypes": {
    params: {
      folder: AbsPath;
      symbol?: string;
      path?: string;
      line?: number;
      column?: number;
    };
    result: {
      supertypes: CodeSymbol[];
      outside?: number;
      answer: CodeAnswer;
    };
  };
  "code.symbols": {
    params: {
      folder: AbsPath;
      path?: string;
      query?: string;
    };
    result: {
      symbols: CodeSymbol[];
      answer: CodeAnswer;
    };
  };
  "code.tidy": {
    params: {
      folder: string;
      path?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "code.upgrade": {
    params: {
      folder: string;
      path?: string;
      plan?: boolean;
      expect?: string;
      partial?: boolean;
      module: string;
      version: string;
    };
    result: {
      changes: CodeChange[];
      applied: boolean;
      id?: string;
      actions?: CodeAction[];
      inputs?: CodeInput[];
      leaves?: string;
      result?: ApiJSON;
      unchanged?: number;
      answer: CodeAnswer;
    };
  };
  "commands.list": {
    params: {};
    result: {
      commands: ExtensionsListed[];
    };
  };
  "commands.run": {
    params: {
      name: string;
      text?: string;
      chat?: IdChat;
      folder?: string;
      id: IdEntry;
    };
    result: {
      sent?: boolean;
      entry?: ChatsEntry;
      notice?: string;
    };
  };
  "debug.adapters": {
    params: {
      folder: AbsPath;
      path?: string;
    };
    result: {
      adapters: DebugRow[];
      fetched?: boolean;
      answer: CodeAnswer;
    };
  };
  "debug.breakpoint": {
    params: {
      session: string;
      chat?: IdChat;
      path: string;
      line: number;
      condition?: string;
      hits?: number;
      log?: string;
      remove?: boolean;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.continue": {
    params: {
      session: string;
      chat?: IdChat;
      to?: {
        path: string;
        line: number;
        condition?: string;
        hits?: number;
        log?: string;
      };
      thread?: number;
      stop?: number;
      count?: number;
      evaluate?: string[];
      wait?: number;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.evaluate": {
    params: {
      session: string;
      chat?: IdChat;
      expressions: string[];
      stop?: number;
      thread?: number;
      frame?: number;
      length?: number;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.exceptions": {
    params: {
      session: string;
      chat?: IdChat;
      stops?: string[];
    };
    result: {
      exceptions: DebugExceptions[];
      answer: CodeAnswer;
    };
  };
  "debug.install": {
    params: {
      adapter: string;
    };
    result: {
      adapters: DebugRow[];
      fetched?: boolean;
      answer: CodeAnswer;
    };
  };
  "debug.launch": {
    params: {
      folder: AbsPath;
      kind: string;
      path: string;
      adapter?: string;
      run?: string;
      args?: string[];
      breakpoints?: {
        path: string;
        line: number;
        condition?: string;
        hits?: number;
        log?: string;
      }[];
      anyway?: boolean;
      stops?: string[];
      evaluate?: string[];
      keep?: boolean;
      wait?: number;
      idle?: number;
      chat?: IdChat;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.list": {
    params: {
      chat?: IdChat;
    };
    result: {
      sessions: DebugSession[];
      answer: CodeAnswer;
    };
  };
  "debug.next": {
    params: {
      session: string;
      chat?: IdChat;
      to?: {
        path: string;
        line: number;
        condition?: string;
        hits?: number;
        log?: string;
      };
      thread?: number;
      stop?: number;
      count?: number;
      evaluate?: string[];
      wait?: number;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.pause": {
    params: {
      session: string;
      chat?: IdChat;
      to?: {
        path: string;
        line: number;
        condition?: string;
        hits?: number;
        log?: string;
      };
      thread?: number;
      stop?: number;
      count?: number;
      evaluate?: string[];
      wait?: number;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.sessions": {
    params: {
      chat?: IdChat;
    };
    events: {
      sessions: DebugSession[];
      answer: CodeAnswer;
    };
    result: {};
  };
  "debug.set": {
    params: {
      session: string;
      chat?: IdChat;
      stop?: number;
      thread?: number;
      frame?: number;
      ref?: number;
      name: string;
      value: string;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.stack": {
    params: {
      session: string;
      chat?: IdChat;
      stop?: number;
      thread?: number;
    };
    result: {
      folder: string;
      frames: DebugFrame[];
      more?: number;
      answer: CodeAnswer;
    };
  };
  "debug.step_in": {
    params: {
      session: string;
      chat?: IdChat;
      to?: {
        path: string;
        line: number;
        condition?: string;
        hits?: number;
        log?: string;
      };
      thread?: number;
      stop?: number;
      count?: number;
      evaluate?: string[];
      wait?: number;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.step_out": {
    params: {
      session: string;
      chat?: IdChat;
      to?: {
        path: string;
        line: number;
        condition?: string;
        hits?: number;
        log?: string;
      };
      thread?: number;
      stop?: number;
      count?: number;
      evaluate?: string[];
      wait?: number;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.stop": {
    params: {
      session: string;
      chat?: IdChat;
    };
    result: {
      session?: DebugSession;
      values?: DebugValue[];
      answer: CodeAnswer;
    };
  };
  "debug.threads": {
    params: {
      session: string;
      chat?: IdChat;
      stop?: number;
    };
    result: {
      folder: string;
      threads: DebugThread[];
      more?: number;
      answer: CodeAnswer;
    };
  };
  "debug.uninstall": {
    params: {
      adapter: string;
    };
    result: {
      adapters: DebugRow[];
      fetched?: boolean;
      answer: CodeAnswer;
    };
  };
  "debug.variables": {
    params: {
      session: string;
      chat?: IdChat;
      stop?: number;
      thread?: number;
      frame?: number;
      ref?: number;
      length?: number;
    };
    result: {
      variables: DebugVariable[];
      cut?: number;
      answer: CodeAnswer;
    };
  };
  "debug.watch": {
    params: {
      session: string;
      chat?: IdChat;
      keep?: boolean;
      printed?: number;
    };
    events: DebugSession;
    result: {};
  };
  "desks.change": {
    params: {
      desk: string;
      base?: number;
      expect?: DesksShown[];
      ops: DesksOp[];
    };
    result: {
      revision: number;
    };
  };
  "desks.create": {
    params: {
      id: string;
      label: string;
      tab: string;
      pane: string;
      draft: string;
    };
    result: {
      id: string;
      label: string;
      revision: number;
      tabs: DesksTab[];
      benches: DesksBench[];
    };
  };
  "desks.watch": {
    params: {};
    events: DesksDeskList;
    result: {};
  };
  "documents.change": {
    params: {
      folder: AbsPath;
      path: string;
      id?: string;
      version: number;
      changes: WorkspaceEdit[];
      origin?: string;
      base?: string;
      restores?: string;
    };
    result: {
      version: number;
    };
  };
  "documents.open": {
    params: {
      folder: AbsPath;
      path: string;
      id?: string;
    };
    events: WorkspaceOpened;
    result: {};
  };
  "documents.read": {
    params: {
      folder: AbsPath;
      path: string;
      id?: string;
    };
    result: WorkspaceRevision;
  };
  "documents.reload": {
    params: {
      folder: AbsPath;
      path: string;
      id?: string;
      merge?: boolean;
      version?: number;
    };
    result: {
      version: number;
    };
  };
  "documents.save": {
    params: {
      folder: AbsPath;
      path: string;
      id?: string;
      overwrite?: boolean;
      format?: boolean;
    };
    result: {
      cursor: ApiCursor;
      version: string;
    };
  };
  "documents.states": {
    params: {
      folder: AbsPath;
      paths?: string[];
    };
    result: {
      documents: {
        path: string;
        disk: string;
        dirty?: boolean;
      }[];
    };
  };
  "engine.hello": {
    params: {
      version: string;
    };
    result: {};
  };
  "engine.publish": {
    params: {
      providers: ModelsProvider[];
      problems?: ModelsProblem[];
      pending?: ModelsKind[];
    };
    result: {};
  };
  "entries.list": {
    params: {
      chat: IdChat;
    };
    result: ChatsTree;
  };
  "entries.read": {
    params: {
      chat: IdChat;
      entry: IdEntry;
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "extensions.register": {
    params: ExtensionsManifest;
    events: ExtensionsRegistered;
    result: {};
  };
  "files.copy": {
    params: {
      folder: AbsPath;
      from: string;
      to: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.follow": {
    params: {
      folder: AbsPath;
      path: string;
      base64?: boolean;
      version?: string;
    };
    events: WorkspaceContent;
    result: {};
  };
  "files.list": {
    params: {
      folder: AbsPath;
      paths?: string[];
    };
    result: WorkspaceEntries;
  };
  "files.mkdir": {
    params: {
      folder: AbsPath;
      path: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.move": {
    params: {
      folder: AbsPath;
      from: string;
      to: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.read": {
    params: {
      folder: AbsPath;
      path: string;
      base64?: boolean;
    };
    result: WorkspaceContent;
  };
  "files.remove": {
    params: {
      folder: AbsPath;
      paths: string[];
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.replace": {
    params: {
      folder: AbsPath;
      query: string;
      regex?: boolean;
      case_sensitive?: boolean;
      replacement: string;
      files: WorkspaceFound[];
    };
    result: {
      replaced: number;
      files: number;
      skipped?: ({
        path: string;
        reason: "changed" | "failed";
        message: string;
      })[];
    };
  };
  "files.search": {
    params: {
      folder: AbsPath;
      query: string;
      regex?: boolean;
      case_sensitive?: boolean;
      whole_word?: boolean;
      include?: string[];
      exclude?: string[];
      limit?: number;
    };
    events: WorkspaceFound;
    result: {
      truncated?: boolean;
    };
  };
  "files.stat": {
    params: {
      path: AbsPath;
    };
    result: WorkspaceStat;
  };
  "files.watch": {
    params: {
      folder: AbsPath;
    };
    events: WorkspaceFilesChange;
    result: {};
  };
  "files.write": {
    params: {
      folder: AbsPath;
      path: string;
      text?: string;
      base64?: string;
      expect?: string;
    };
    result: {
      cursor: ApiCursor;
      version: string;
    };
  };
  "git.blame": {
    params: {
      folder: AbsPath;
      path: string;
    };
    result: {
      ranges: WorkspaceRange[];
      commits: WorkspaceCommit[];
    };
  };
  "git.blob": {
    params: {
      folder: AbsPath;
      id: string;
    };
    result: {
      blob: WorkspaceSide;
    };
  };
  "git.branch": {
    params: {
      folder: AbsPath;
      name: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.changes": {
    params: {
      folder: AbsPath;
      old: string;
      new: string;
      ignore_whitespace?: boolean;
    };
    result: {
      files: WorkspaceChanged[];
    };
  };
  "git.check_commit": {
    params: {
      folder: AbsPath;
      stage?: string[];
      push?: boolean;
    };
    result: {
      folder?: string;
      commit: string[];
      push: string[];
      state: string;
    };
  };
  "git.check_push": {
    params: {
      folder: AbsPath;
      pull_request: string;
    };
    result: {
      remote: string;
      ref: string;
    };
  };
  "git.checkout": {
    params: {
      folder: AbsPath;
      branch: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.commit": {
    params: {
      folder: AbsPath;
      message: string;
      stage?: string[];
      expect?: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.discard": {
    params: {
      folder: AbsPath;
      paths: string[];
      staged?: boolean;
      hunk?: WorkspaceHunk;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.file": {
    params: {
      folder: AbsPath;
      old: string;
      new: string;
      path: string;
    };
    result: {
      old?: WorkspaceSide;
      new?: WorkspaceSide;
    };
  };
  "git.log": {
    params: {
      folder: AbsPath;
      rev?: string;
      skip?: number;
      limit?: number;
    };
    result: {
      commits: WorkspaceCommit[];
      more: boolean;
    };
  };
  "git.patches": {
    params: {
      folder: AbsPath;
      old: string;
      new: string;
      paths: string[];
      ignore_whitespace?: boolean;
    };
    result: {
      patches: WorkspaceChanged[];
    };
  };
  "git.push": {
    params: {
      folder: AbsPath;
      id: IdPush;
      pull_request?: string;
    };
    result: WorkspacePush;
  };
  "git.refs": {
    params: {
      folder: AbsPath;
    };
    result: {
      head?: string;
      branch?: string;
      branches: WorkspaceBranch[];
      remotes: string[];
      default?: string;
    };
  };
  "git.stage": {
    params: {
      folder: AbsPath;
      paths: string[];
      hunk?: WorkspaceHunk;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.status": {
    params: {
      folder: AbsPath;
    };
    result: WorkspaceChange;
  };
  "git.unstage": {
    params: {
      folder: AbsPath;
      paths: string[];
      hunk?: WorkspaceHunk;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.watch": {
    params: {
      folder: AbsPath;
    };
    events: WorkspaceChange;
    result: {};
  };
  "github.create_pull_request": {
    params: {
      folder: AbsPath;
      branch?: string;
      title?: string;
      body?: string;
      draft?: boolean;
    };
    result: WorkspacePullRequestOpened;
  };
  "github.status": {
    params: {
      folder: AbsPath;
    };
    result: WorkspaceGitHub;
  };
  "imports.run": {
    params: {
      sessions: ImportsNamed[];
    };
    result: {
      chats: ImportsMade[];
      failed: ImportsFailed[];
    };
  };
  "imports.scan": {
    params: {
      since?: number;
    };
    result: {
      sessions: ImportsSession[];
    };
  };
  "inbox.deliver": {
    params: {
      chat: IdChat;
    };
    result: {};
  };
  "inbox.edit": {
    params: {
      chat: IdChat;
      item: IdEntry;
      text?: string;
      files?: ChatsAttachment[];
      delivery?: StoreDelivery;
    };
    result: {};
  };
  "inbox.move": {
    params: {
      chat: IdChat;
      item: IdEntry;
      before?: IdEntry;
    };
    result: {};
  };
  "inbox.release": {
    params: {
      chat: IdChat;
      items: IdEntry[];
    };
    result: {};
  };
  "inbox.remove": {
    params: {
      chat: IdChat;
      item: IdEntry;
    };
    result: {};
  };
  "language.apply": {
    params: {
      folder: AbsPath;
      path: string;
      edit: ApiJSONObject;
    };
    result: {};
  };
  "language.assign": {
    params: {
      folder: AbsPath;
      path: string;
      language?: string;
    };
    result: {};
  };
  "language.diagnostics": {
    params: {
      folder: AbsPath;
      path: string;
    };
    events: {
      diagnostics: ApiJSONObject[];
      off?: LanguageOff;
    };
    result: {};
  };
  "language.move": {
    params: {
      folder: AbsPath;
      from: string;
      to: string;
    };
    result: {};
  };
  "language.refreshes": {
    params: {
      folder: AbsPath;
      path: string;
    };
    events: {};
    result: {};
  };
  "language.request": {
    params: {
      folder: AbsPath;
      path: string;
      method: string;
      params: ApiJSONObject;
    };
    result: {
      result: unknown;
    };
  };
  "language.restart": {
    params: {
      folder: AbsPath;
      path: string;
    };
    result: {};
  };
  "language.status": {
    params: {
      folder: AbsPath;
      path: string;
    };
    result: {
      servers: LanguageStatus[];
    };
  };
  "language.tokens": {
    params: {
      folder: AbsPath;
      path: string;
    };
    result: {
      types: string[];
      modifiers: string[];
      data: number[];
    };
  };
  "language.uses": {
    params: {
      folder: AbsPath;
      path: string;
      line: number;
      column: number;
    };
    result: {
      uses: LanguageUse[];
      others: string[];
      unchecked?: string[];
      state: LanguageCoverage;
      why?: string;
    };
  };
  "mcp.add": {
    params: ExtensionsMCPServer;
    result: {};
  };
  "mcp.answer": {
    params: {
      id: string;
      value: string;
    };
    result: {};
  };
  "mcp.cancel": {
    params: {
      id: string;
    };
    result: {};
  };
  "mcp.login": {
    params: {
      id: string;
      name: ExtensionsMCPName;
      browser?: string;
    };
    events: ModelsStep;
    result: {};
  };
  "mcp.logout": {
    params: {
      name: ExtensionsMCPName;
    };
    result: {};
  };
  "mcp.reconnect": {
    params: {
      name: ExtensionsMCPName;
    };
    result: {};
  };
  "mcp.remove": {
    params: {
      name: ExtensionsMCPName;
    };
    result: {};
  };
  "mcp.report": {
    params: {
      name: ExtensionsMCPName;
      state: ExtensionsMCPState;
      error?: string;
    };
    result: {};
  };
  "mcp.watch": {
    params: {};
    events: {
      servers: ExtensionsMCPView[];
    };
    result: {};
  };
  "models.refresh": {
    params: {};
    result: {
      added: {
        provider: string;
        id: string;
        name: string;
      }[];
      removed: {
        provider: string;
        id: string;
        name: string;
      }[];
    };
  };
  "models.refresh_limits": {
    params: {};
    result: {};
  };
  "models.set_default": {
    params: {
      model?: StoreModel;
      thinking?: StoreThinking;
    };
    result: {
      model?: StoreModel;
      thinking?: StoreThinking;
    };
  };
  "models.set_enabled": {
    params: {
      provider: string;
      enabled: boolean;
    };
    result: {};
  };
  "models.set_listing": {
    params: {
      model: StoreModel;
      hidden?: boolean;
      starred?: boolean;
    };
    result: {};
  };
  "models.set_listings": {
    params: {
      listings: {
        model: StoreModel;
        hidden?: boolean;
        starred?: boolean;
      }[];
    };
    result: {};
  };
  "models.update_agent": {
    params: {
      provider: string;
    };
    result: {
      version?: string;
    };
  };
  "models.watch": {
    params: {};
    events: ModelsView;
    result: {};
  };
  "moves.apply": {
    params: {
      id: string;
      folder: AbsPath;
    };
    result: {
      kind: "applied" | "conflicts";
      files: string[];
    };
  };
  "moves.land": {
    params: {
      id: string;
      folder: AbsPath;
      branch?: string;
    };
    result: {
      branch: string;
      files: number;
      mixed: boolean;
    };
  };
  "moves.match": {
    params: {
      remote: string;
    };
    result: {
      folders: string[];
    };
  };
  "moves.open": {
    params: {
      id: string;
      folder: AbsPath;
      chat: IdChat;
      branch?: string;
    };
    result: {
      folder: string;
      branch: string;
      chat: boolean;
    };
  };
  "moves.pack": {
    params: {
      id: string;
      folder: AbsPath;
      chat?: IdChat;
    };
    result: {
      bytes: number;
      tip: string;
      branch?: string;
      remote?: string;
      files: number;
      commits: number;
      left: WorkspaceLeft[];
    };
  };
  "moves.remote": {
    params: {
      folder: AbsPath;
    };
    result: {
      remote?: string;
    };
  };
  "ports.check": {
    params: {
      port: number;
      host?: string;
    };
    result: PortsChecked;
  };
  "ports.forward": {
    params: {
      port: number;
      host?: string;
    };
    result: PortsForward;
  };
  "ports.forwards": {
    params: {};
    events: PortsForwards;
    result: {};
  };
  "ports.watch": {
    params: {};
    events: PortsListening;
    result: {};
  };
  "problems.watch": {
    params: {
      folder: AbsPath;
    };
    events: ProblemsFound;
    result: {};
  };
  "profile.capture": {
    params: {
      folder: AbsPath;
      path?: string;
      run?: string;
      bench?: string;
      benchtime?: number;
      kind?: string;
      sample?: string;
      cum?: boolean;
      all?: boolean;
      timeout?: number;
    };
    result: {
      functions: TestsFunction[];
      of: number;
      measure: TestsMeasure;
      profile?: TestsCapture;
      evicted?: string[];
      output?: string;
      answer: CodeAnswer;
    };
  };
  "profile.lines": {
    params: {
      folder: AbsPath;
      id: string;
      function: string;
      sample?: string;
    };
    result: {
      functions: TestsSource[];
      measure: TestsMeasure;
      profile: TestsCapture;
      answer: CodeAnswer;
    };
  };
  "profile.peek": {
    params: {
      folder: AbsPath;
      id: string;
      function: string;
      sample?: string;
    };
    result: {
      functions: TestsPeek[];
      measure: TestsMeasure;
      profile: TestsCapture;
      answer: CodeAnswer;
    };
  };
  "profile.remove": {
    params: {
      ids?: string[];
      all?: boolean;
    };
    result: {
      removed: string[];
    };
  };
  "profile.saved": {
    params: {
      folder: AbsPath;
    };
    result: {
      profiles: TestsCapture[];
      bytes: number;
      evicted?: string[];
      answer: CodeAnswer;
    };
  };
  "profile.top": {
    params: {
      folder: AbsPath;
      id: string;
      sample?: string;
      cum?: boolean;
      all?: boolean;
    };
    result: {
      functions: TestsFunction[];
      of: number;
      measure: TestsMeasure;
      profile?: TestsCapture;
      evicted?: string[];
      output?: string;
      answer: CodeAnswer;
    };
  };
  "programs.find": {
    params: {
      name: string;
      path: string[];
      outside?: string[];
    };
    result: {
      command?: string[];
    };
  };
  "review.keep": {
    params: {
      folder: AbsPath;
      path: string;
      version: number;
      base?: string;
    };
    result: {
      version?: number;
    };
  };
  "review.keep_all": {
    params: {
      folder: AbsPath;
    };
    result: {
      kept: number;
    };
  };
  "review.undo": {
    params: {
      folder: AbsPath;
      path: string;
      version: number;
      id?: string;
      document: number;
      edit?: ReviewEdit;
    };
    result: {
      left?: number;
      removed?: boolean;
    };
  };
  "review.watch": {
    params: {
      folder: AbsPath;
    };
    events: ReviewView;
    result: {};
  };
  "runs.append": {
    params: {
      run: IdRun;
      id: IdEntry;
      parts: ChatsPart[];
      usage?: StoreUsage;
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "runs.attachment": {
    params: {
      run: IdRun;
      path: string;
    };
    result: {
      base64: string;
      mime: string;
    };
  };
  "runs.claim": {
    params: {
      wait?: boolean;
    };
    events: {
      run: StoreRun;
      chat: StoreChat;
      history: ChatsEntry[];
      model?: StoreModel;
      thinking?: StoreThinking;
      instructions?: ResourcesInstructions;
      compact?: StoreCompaction;
      untitled?: boolean;
      cut_off?: boolean;
      untrusted?: boolean;
      distrust?: string[];
      tools?: ChatsToolKind[];
    };
    result: {
      run?: StoreRun;
    };
  };
  "runs.compact": {
    params: {
      run: IdRun;
      id: IdEntry;
      text: string;
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "runs.continue": {
    params: {
      chat: IdChat;
      model?: StoreModel;
      after?: IdEntry;
      background?: boolean;
    };
    events: {
      run: StoreRun;
      chat: StoreChat;
      history: ChatsEntry[];
      model?: StoreModel;
      thinking?: StoreThinking;
      instructions?: ResourcesInstructions;
      compact?: StoreCompaction;
      untitled?: boolean;
      cut_off?: boolean;
      untrusted?: boolean;
      distrust?: string[];
      tools?: ChatsToolKind[];
    };
    result: {
      run?: StoreRun;
    };
  };
  "runs.delegate": {
    params: {
      chat: IdChat;
      call?: string;
      title?: string;
      task: string;
      model?: string;
      background?: boolean;
    };
    events: {
      run: StoreRun;
      chat: StoreChat;
      history: ChatsEntry[];
      model?: StoreModel;
      thinking?: StoreThinking;
      instructions?: ResourcesInstructions;
      compact?: StoreCompaction;
      untitled?: boolean;
      cut_off?: boolean;
      untrusted?: boolean;
      distrust?: string[];
      tools?: ChatsToolKind[];
    };
    result: {
      run?: StoreRun;
    };
  };
  "runs.finish": {
    params: {
      run: IdRun;
      error?: string;
      failure?: StoreFailure;
      told?: boolean;
      resets_at?: string;
    };
    result: {
      run: StoreRun;
    };
  };
  "runs.hold": {
    params: {
      run: IdRun;
      tree?: string;
    };
    events: {
      state: string;
    };
    result: {};
  };
  "runs.keep": {
    params: {
      run: IdRun;
    };
    result: {};
  };
  "runs.outcome": {
    params: {
      run: IdRun;
      error?: string;
    };
    result: {};
  };
  "runs.progress": {
    params: {
      run: IdRun;
      item: string;
      kind: ChatsLiveKind;
      text?: string;
      name?: string;
      input?: ApiJSONObject;
      attempt?: number;
      until?: string;
    };
    result: {};
  };
  "runs.read": {
    params: {
      run: IdRun;
      path: string;
      line?: number;
      limit?: number;
    };
    result: {
      text: string;
    };
  };
  "runs.report": {
    params: {
      chat: IdChat;
      command: string;
      text?: string;
      outcome?: ChatsOutcome;
    };
    result: {};
  };
  "runs.result": {
    params: {
      run: IdRun;
      call: string;
      text: string;
      outcome?: ChatsOutcome;
      edits?: ChatsWrite[];
      child?: IdChat;
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "runs.retry": {
    params: {
      chat: IdChat;
      run: IdRun;
    };
    result: {};
  };
  "runs.spend": {
    params: {
      run: IdRun;
      usage: StoreUsage;
    };
    result: {};
  };
  "runs.stop": {
    params: {
      chat: IdChat;
      run: IdRun;
      force?: boolean;
      keep?: boolean;
    };
    result: {
      withdrawn?: ChatsWithdrawn[];
    };
  };
  "runs.take": {
    params: {
      run: IdRun;
      after: IdEntry;
    };
    result: {
      entries: ChatsEntry[];
    };
  };
  "runs.wait": {
    params: {
      run: IdRun;
    };
    result: {};
  };
  "secrets.list": {
    params: {};
    result: {
      secrets: SecretsSecret[];
    };
  };
  "secrets.put": {
    params: {
      name: SecretsName;
      value: string;
      days?: number;
    };
    result: {
      path: string;
    };
  };
  "secrets.remove": {
    params: {
      name: string;
    };
    result: {};
  };
  "server.memory": {
    params: {};
    result: AppMemory;
  };
  "server.pairing.close": {
    params: {};
    result: {};
  };
  "server.pairing.confirm": {
    params: {
      device: string;
    };
    result: {};
  };
  "server.pairing.open": {
    params: {};
    result: {
      link: string;
      qr: string[];
      until: string;
    };
  };
  "server.pairing.reject": {
    params: {
      device: string;
    };
    result: {};
  };
  "server.pairing.remove": {
    params: {
      device: string;
    };
    result: {};
  };
  "server.pairing.request": {
    params: {
      token: string;
      name?: string;
    };
    events: {
      state: TailscaleAnswer;
      code?: string;
    };
    result: {};
  };
  "server.pairing.watch": {
    params: {};
    events: TailscalePairing;
    result: {};
  };
  "server.rename": {
    params: {
      name: string;
    };
    result: {
      version: string;
      build: string;
      schema: string;
      id: string;
      name: string;
      address?: string;
      home?: string;
      started_at?: string;
      stopping_at?: string;
      unsaved_id?: string;
      revision?: number;
      oldest_client?: number;
    };
  };
  "server.stop": {
    params: {
      if_safe?: boolean;
      if_saved?: boolean;
      if_kept?: boolean;
    };
    result: {
      lost?: string[];
    };
  };
  "server.tailscale.disable": {
    params: {};
    result: TailscaleStatus;
  };
  "server.tailscale.enable": {
    params: {};
    result: TailscaleStatus;
  };
  "server.tailscale.logout": {
    params: {};
    result: TailscaleStatus;
  };
  "server.tailscale.watch": {
    params: {};
    events: TailscaleStatus;
    result: {};
  };
  "server.version": {
    params: {};
    result: {
      version: string;
      build: string;
      schema: string;
      id: string;
      name: string;
      address?: string;
      home?: string;
      started_at?: string;
      stopping_at?: string;
      unsaved_id?: string;
      revision?: number;
      oldest_client?: number;
    };
  };
  "server.watch": {
    params: {};
    events: {
      version: string;
      build: string;
      schema: string;
      id: string;
      name: string;
      address?: string;
      home?: string;
      started_at?: string;
      stopping_at?: string;
      unsaved_id?: string;
      revision?: number;
      oldest_client?: number;
    };
    result: {};
  };
  "server.work": {
    params: {};
    result: AppWork;
  };
  "settings.set": {
    params: {
      id: string;
      value: ApiJSON;
    };
    result: {};
  };
  "settings.watch": {
    params: {};
    events: {
      settings: SettingsSetting[];
      sections: SettingsSection[];
    };
    result: {};
  };
  "terminals.connect": {
    params: {
      stream_history?: boolean;
    };
    result: TerminalsTicket;
  };
  "terminals.input": {
    params: {
      id: IdTerminal;
      parts: TerminalsInputPart[];
    };
    result: TerminalsTyped;
  };
  "terminals.read": {
    params: {
      id: IdTerminal;
      after?: number;
      epoch?: number;
    };
    result: TerminalsOutput;
  };
  "terminals.remove": {
    params: {
      id: IdTerminal;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "terminals.rename": {
    params: {
      id: IdTerminal;
      title: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "terminals.rerun": {
    params: {
      id: IdTerminal;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "terminals.start": {
    params: {
      id: IdTerminal;
      folder: AbsPath;
      command?: string;
      chat?: IdChat;
      columns: number;
      rows: number;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "terminals.stop": {
    params: {
      id: IdTerminal;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "terminals.watch": {
    params: {
      chat?: IdChat;
    };
    events: TerminalsListed;
    result: {};
  };
  "terminals.write": {
    params: {
      id: IdTerminal;
      data: string;
    };
    result: {};
  };
  "tests.follow": {
    params: {
      folder: AbsPath;
      paths?: string[];
      run?: string;
      cover?: boolean;
      uncovered?: string;
      missed?: boolean;
      fresh?: boolean;
      full?: boolean;
      list?: TestsOutcome[];
      timeout?: number;
    };
    events: TestsProgress;
    result: {
      failures: TestsFailure[];
      tests?: TestsListed[];
      counts: TestsCounts;
      runs: TestsRun[];
      unserved?: string[];
      untested?: string[];
      coverage?: TestsCovered[];
      uncovered?: TestsRange[];
      versions?: { [k: string]: string };
      answer: CodeAnswer;
    };
  };
  "tests.list": {
    params: {
      folder: AbsPath;
      path: string;
    };
    result: {
      runner?: string;
      folder?: string;
      tests: TestsDeclares[];
      run?: string;
      inside?: string;
      answer: CodeAnswer;
    };
  };
  "tests.run": {
    params: {
      folder: AbsPath;
      paths?: string[];
      run?: string;
      cover?: boolean;
      uncovered?: string;
      missed?: boolean;
      fresh?: boolean;
      full?: boolean;
      list?: TestsOutcome[];
      timeout?: number;
    };
    result: {
      failures: TestsFailure[];
      tests?: TestsListed[];
      counts: TestsCounts;
      runs: TestsRun[];
      unserved?: string[];
      untested?: string[];
      coverage?: TestsCovered[];
      uncovered?: TestsRange[];
      versions?: { [k: string]: string };
      answer: CodeAnswer;
    };
  };
  "tools.call": {
    params: {
      run: IdRun;
      call: string;
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "tools.list": {
    params: {
      run?: IdRun;
    };
    result: {
      tools: ExtensionsTool[];
    };
  };
  "tools.nest": {
    params: {
      run: IdRun;
      parent: string;
      name: string;
      input: ApiJSONObject;
    };
    result: {
      call: string;
      output: string;
      outcome: ChatsOutcome;
    };
  };
  "tools.run": {
    params: {
      run: IdRun;
      call?: string;
      parent?: string;
      name: string;
      input: ApiJSONObject;
    };
    result: {
      output: string;
      outcome: ChatsOutcome;
      edits?: ChatsWrite[];
    };
  };
  "turns.list": {
    params: {
      chat: IdChat;
      before: IdEntry;
      brief?: boolean;
    };
    result: ChatsTurns;
  };
  "turns.watch": {
    params: {
      chat: IdChat;
      brief?: boolean;
      after?: StoreSequence;
    };
    events: ChatsChange;
    result: {};
  };
  "usage.list": {
    params: {
      chat?: IdChat;
      since?: string;
      until?: string;
      zone?: string;
    };
    result: ChatsUsageList;
  };
  "work.list": {
    params: {
      chat: IdChat;
      turn: IdEntry;
      before?: string;
      brief?: boolean;
    };
    result: ChatsWorkChange;
  };
  "work.watch": {
    params: {
      chat: IdChat;
      turn: IdEntry;
      before?: string;
      brief?: boolean;
    };
    events: ChatsWorkChange;
    result: {};
  };
  "workspace.trust": {
    params: {
      folder: string;
      trusted?: boolean;
    };
    result: {};
  };
  "workspace.trusted": {
    params: {};
    result: {
      folders: string[];
    };
  };
  "workspaces.add": {
    params: {
      id: IdWorkspace;
      path: AbsPath;
      name?: string;
    };
    result: {
      id: IdWorkspace;
      path: string;
      name: string;
      pinned?: boolean;
      exists: boolean;
      git: boolean;
      main?: string;
      trusted: boolean;
      chats: number;
    };
  };
  "workspaces.clone": {
    params: {
      id: IdWorkspace;
      url: string;
      path: AbsPath;
      name?: string;
    };
    events: {
      phase: string;
      percent?: number;
    };
    result: {
      id: IdWorkspace;
      path: string;
      name: string;
      pinned?: boolean;
      exists: boolean;
      git: boolean;
      main?: string;
      trusted: boolean;
      chats: number;
    };
  };
  "workspaces.remove": {
    params: {
      workspace: IdWorkspace;
    };
    result: {
      kind: "ok" | "busy";
    };
  };
  "workspaces.update": {
    params: {
      workspace: IdWorkspace;
      name?: string;
      pinned?: boolean;
      position?: number;
    };
    result: {};
  };
  "workspaces.watch": {
    params: {};
    events: WorkspacesWorkspaceList;
    result: {};
  };
}

export interface Services {
  browser: {
    "browser.act": {
      params: {
        chat: IdChat;
        run: IdRun;
        action: CapabilitiesAction;
        args: ApiJSONObject;
      };
      result: {
        text: string;
        page?: string;
        image?: string;
      };
    };
  };
  canvas: {
    "canvas.render": {
      params: CanvasClientRenderParams;
      result: CanvasClientRenderResult;
    };
  };
  extension: {
    "extension.tool": {
      params: {
        extension: string;
        tool: string;
        input: ApiJSONObject;
        chat: IdChat;
        run: IdRun;
        call: string;
        folder?: string;
      };
      events: {
        output: string;
      };
      result: {
        output: string;
        outcome?: ChatsOutcome;
        edits?: ChatsWrite[];
        images?: ExtensionsImage[];
      };
    };
    "extension.command": {
      params: {
        extension: string;
        command: string;
        text?: string;
        chat?: IdChat;
        folder?: string;
      };
      result: {
        send?: string;
        notice?: string;
      };
    };
  };
  imports: {
    "imports.read": {
      params: {
        provider: string;
        id: string;
        path: string;
        folder: string;
      };
      events: ImportsSaid;
      result: {
        model?: string;
      };
    };
  };
  mcp: {
    "mcp.login": {
      params: {
        id: string;
        name: ExtensionsMCPName;
        browser?: string;
      };
      events: ModelsStep;
      result: {};
    };
    "mcp.answer": {
      params: {
        id: string;
        value: string;
      };
      result: {};
    };
    "mcp.reconnect": {
      params: {
        name: ExtensionsMCPName;
      };
      result: {};
    };
  };
  models: {
    "models.refresh": {
      params: {};
      result: {};
    };
    "models.refresh_limits": {
      params: {};
      result: {};
    };
    "models.update_agent": {
      params: {
        provider: string;
      };
      result: {
        version?: string;
      };
    };
    "accounts.select": {
      params: {
        provider: string;
        account: string;
      };
      result: {};
    };
    "accounts.rename": {
      params: {
        provider: string;
        account: string;
        label: string;
      };
      result: {};
    };
    "accounts.remove": {
      params: {
        provider: string;
        account: string;
      };
      result: {};
    };
    "accounts.login": {
      params: {
        id: string;
        provider: string;
        method: string;
        label?: string;
        browser?: string;
      };
      events: ModelsStep;
      result: {};
    };
    "accounts.answer": {
      params: {
        id: string;
        value: string;
      };
      result: {};
    };
    "models.offered": {
      params: {
        provider: string;
      };
      result: {
        models: ModelsModel[];
      };
    };
    "models.probe": {
      params: {
        provider?: string;
        address?: string;
        api?: ModelsWire;
        key?: string;
      };
      result: {
        models: string[];
      };
    };
    "models.add_provider": {
      params: {
        name: string;
        address: string;
        api: ModelsWire;
        key?: string;
        models: string[];
      };
      result: {
        provider: string;
        file: string;
      };
    };
  };
}

export type Frame = FrameRequest | FrameCancel | FrameEvent | FrameResponse;

export interface MethodFacts {
  readonly since?: number;
  readonly params?: { readonly [field: string]: number };
  readonly repeatable?: true;
  readonly ordered?: true;
  readonly local?: true;
  readonly stream?: true;
}

export const methods: { readonly [M in keyof Methods]: MethodFacts } = {
  "accounts.answer": {},
  "accounts.cancel": {},
  "accounts.login": {
    "repeatable": true,
    "stream": true
  },
  "accounts.remove": {},
  "accounts.rename": {},
  "accounts.select": {},
  "activity.act": {},
  "activity.leave": {},
  "activity.notify": {
    "stream": true
  },
  "activity.watch": {
    "repeatable": true,
    "stream": true
  },
  "blobs.read": {},
  "blobs.write": {},
  "browser.act": {},
  "canvas.read": {
    "repeatable": true
  },
  "canvas.render": {},
  "canvas.report": {
    "repeatable": true
  },
  "canvas.state": {
    "repeatable": true
  },
  "canvas.watch": {
    "repeatable": true,
    "stream": true
  },
  "catalog.watch": {
    "repeatable": true,
    "stream": true
  },
  "chats.archive": {
    "repeatable": true,
    "ordered": true
  },
  "chats.changes": {
    "since": 18,
    "repeatable": true
  },
  "chats.compact": {
    "repeatable": true
  },
  "chats.create": {
    "repeatable": true,
    "ordered": true
  },
  "chats.delete": {
    "params": {
      "stop": 10
    },
    "repeatable": true,
    "ordered": true
  },
  "chats.edit": {
    "params": {
      "model": 18,
      "thinking": 18
    },
    "repeatable": true,
    "ordered": true
  },
  "chats.fork": {
    "repeatable": true,
    "ordered": true
  },
  "chats.list": {
    "repeatable": true
  },
  "chats.mark_read": {
    "repeatable": true
  },
  "chats.move": {
    "ordered": true
  },
  "chats.read": {
    "repeatable": true
  },
  "chats.send": {
    "repeatable": true,
    "ordered": true
  },
  "chats.settle": {
    "since": 1,
    "repeatable": true,
    "ordered": true
  },
  "chats.title": {},
  "chats.unwatched": {
    "repeatable": true
  },
  "chats.update": {
    "ordered": true
  },
  "chats.watch": {
    "repeatable": true,
    "stream": true
  },
  "code.act": {
    "since": 11
  },
  "code.actions": {
    "since": 11,
    "repeatable": true
  },
  "code.callees": {
    "since": 11,
    "repeatable": true
  },
  "code.callers": {
    "since": 11,
    "repeatable": true
  },
  "code.check": {
    "since": 11,
    "repeatable": true
  },
  "code.definition": {
    "since": 11,
    "repeatable": true
  },
  "code.deps": {
    "since": 11,
    "repeatable": true
  },
  "code.extract": {
    "since": 11
  },
  "code.fix": {
    "since": 11
  },
  "code.format": {
    "since": 11
  },
  "code.generate": {
    "since": 11
  },
  "code.implement": {
    "since": 11
  },
  "code.implementations": {
    "since": 11,
    "repeatable": true
  },
  "code.imports": {
    "since": 11
  },
  "code.inline": {
    "since": 11
  },
  "code.move": {
    "since": 11
  },
  "code.references": {
    "since": 11,
    "repeatable": true
  },
  "code.rename": {
    "since": 11
  },
  "code.show": {
    "since": 15,
    "repeatable": true
  },
  "code.signature": {
    "since": 11
  },
  "code.status": {
    "since": 11,
    "repeatable": true
  },
  "code.subtypes": {
    "since": 11,
    "repeatable": true
  },
  "code.supertypes": {
    "since": 11,
    "repeatable": true
  },
  "code.symbols": {
    "since": 11,
    "repeatable": true
  },
  "code.tidy": {
    "since": 11
  },
  "code.upgrade": {
    "since": 11
  },
  "commands.list": {
    "repeatable": true
  },
  "commands.run": {},
  "debug.adapters": {
    "since": 11,
    "repeatable": true
  },
  "debug.breakpoint": {
    "since": 11
  },
  "debug.continue": {
    "since": 11,
    "params": {
      "thread": 13,
      "stop": 14
    }
  },
  "debug.evaluate": {
    "since": 11,
    "params": {
      "stop": 14,
      "thread": 13
    }
  },
  "debug.exceptions": {
    "since": 13
  },
  "debug.install": {
    "since": 13,
    "repeatable": true
  },
  "debug.launch": {
    "since": 11,
    "params": {
      "anyway": 13,
      "stops": 13,
      "idle": 14
    }
  },
  "debug.list": {
    "since": 11,
    "repeatable": true
  },
  "debug.next": {
    "since": 11,
    "params": {
      "thread": 13,
      "stop": 14
    }
  },
  "debug.pause": {
    "since": 11,
    "params": {
      "thread": 13,
      "stop": 14
    }
  },
  "debug.sessions": {
    "since": 14,
    "repeatable": true,
    "stream": true
  },
  "debug.set": {
    "since": 13,
    "params": {
      "stop": 14
    }
  },
  "debug.stack": {
    "since": 11,
    "params": {
      "stop": 14,
      "thread": 13
    }
  },
  "debug.step_in": {
    "since": 11,
    "params": {
      "thread": 13,
      "stop": 14
    }
  },
  "debug.step_out": {
    "since": 11,
    "params": {
      "thread": 13,
      "stop": 14
    }
  },
  "debug.stop": {
    "since": 11
  },
  "debug.threads": {
    "since": 13,
    "params": {
      "stop": 14
    }
  },
  "debug.uninstall": {
    "since": 13
  },
  "debug.variables": {
    "since": 11,
    "params": {
      "stop": 14,
      "thread": 13
    }
  },
  "debug.watch": {
    "since": 11,
    "params": {
      "keep": 14,
      "printed": 13
    },
    "repeatable": true,
    "stream": true
  },
  "desks.change": {
    "since": 3,
    "params": {
      "expect": 39
    },
    "ordered": true
  },
  "desks.create": {
    "since": 3,
    "repeatable": true,
    "ordered": true
  },
  "desks.watch": {
    "since": 3,
    "repeatable": true,
    "stream": true
  },
  "documents.change": {
    "params": {
      "id": 27,
      "base": 18,
      "restores": 27
    }
  },
  "documents.open": {
    "params": {
      "id": 27
    },
    "repeatable": true,
    "stream": true
  },
  "documents.read": {
    "params": {
      "id": 27
    },
    "repeatable": true
  },
  "documents.reload": {
    "params": {
      "id": 27,
      "version": 27
    }
  },
  "documents.save": {
    "params": {
      "id": 27,
      "format": 30
    }
  },
  "documents.states": {
    "since": 20,
    "repeatable": true
  },
  "engine.hello": {},
  "engine.publish": {},
  "entries.list": {
    "repeatable": true
  },
  "entries.read": {
    "repeatable": true
  },
  "extensions.register": {
    "stream": true
  },
  "files.copy": {},
  "files.follow": {
    "repeatable": true,
    "stream": true
  },
  "files.list": {
    "since": 7,
    "repeatable": true
  },
  "files.mkdir": {},
  "files.move": {},
  "files.read": {
    "repeatable": true
  },
  "files.remove": {},
  "files.replace": {
    "since": 33
  },
  "files.search": {
    "stream": true
  },
  "files.stat": {
    "repeatable": true
  },
  "files.watch": {
    "repeatable": true,
    "stream": true
  },
  "files.write": {},
  "git.blame": {
    "repeatable": true
  },
  "git.blob": {
    "repeatable": true
  },
  "git.branch": {},
  "git.changes": {
    "repeatable": true
  },
  "git.check_commit": {
    "since": 27,
    "repeatable": true
  },
  "git.check_push": {
    "since": 27,
    "repeatable": true
  },
  "git.checkout": {},
  "git.commit": {
    "params": {
      "stage": 18,
      "expect": 27
    }
  },
  "git.discard": {
    "params": {
      "staged": 27,
      "hunk": 34
    }
  },
  "git.file": {
    "repeatable": true
  },
  "git.log": {
    "repeatable": true
  },
  "git.patches": {
    "repeatable": true
  },
  "git.push": {
    "params": {
      "pull_request": 27
    },
    "repeatable": true
  },
  "git.refs": {
    "repeatable": true
  },
  "git.stage": {
    "params": {
      "hunk": 34
    }
  },
  "git.status": {
    "repeatable": true
  },
  "git.unstage": {
    "params": {
      "hunk": 34
    }
  },
  "git.watch": {
    "repeatable": true,
    "stream": true
  },
  "github.create_pull_request": {
    "params": {
      "branch": 27
    },
    "repeatable": true
  },
  "github.status": {
    "repeatable": true
  },
  "imports.run": {
    "since": 17,
    "repeatable": true
  },
  "imports.scan": {
    "since": 17,
    "repeatable": true
  },
  "inbox.deliver": {
    "repeatable": true
  },
  "inbox.edit": {
    "repeatable": true,
    "ordered": true
  },
  "inbox.move": {
    "repeatable": true,
    "ordered": true
  },
  "inbox.release": {
    "since": 27,
    "repeatable": true
  },
  "inbox.remove": {
    "repeatable": true
  },
  "language.apply": {},
  "language.assign": {
    "since": 32
  },
  "language.diagnostics": {
    "repeatable": true,
    "stream": true
  },
  "language.move": {},
  "language.refreshes": {
    "since": 38,
    "repeatable": true,
    "stream": true
  },
  "language.request": {},
  "language.restart": {
    "since": 30
  },
  "language.status": {
    "repeatable": true
  },
  "language.tokens": {
    "repeatable": true
  },
  "language.uses": {
    "since": 16,
    "repeatable": true
  },
  "mcp.add": {},
  "mcp.answer": {},
  "mcp.cancel": {},
  "mcp.login": {
    "repeatable": true,
    "stream": true
  },
  "mcp.logout": {
    "since": 18
  },
  "mcp.reconnect": {},
  "mcp.remove": {},
  "mcp.report": {},
  "mcp.watch": {
    "repeatable": true,
    "stream": true
  },
  "models.refresh": {},
  "models.refresh_limits": {
    "since": 41
  },
  "models.set_default": {},
  "models.set_enabled": {},
  "models.set_listing": {},
  "models.set_listings": {},
  "models.update_agent": {
    "since": 27
  },
  "models.watch": {
    "repeatable": true,
    "stream": true
  },
  "moves.apply": {
    "since": 26,
    "repeatable": true
  },
  "moves.land": {
    "since": 26,
    "repeatable": true
  },
  "moves.match": {
    "since": 26,
    "repeatable": true
  },
  "moves.open": {
    "since": 26,
    "repeatable": true
  },
  "moves.pack": {
    "since": 26,
    "repeatable": true
  },
  "moves.remote": {
    "since": 26,
    "repeatable": true
  },
  "ports.check": {
    "since": 31,
    "repeatable": true
  },
  "ports.forward": {
    "repeatable": true
  },
  "ports.forwards": {
    "since": 31,
    "repeatable": true,
    "stream": true
  },
  "ports.watch": {
    "repeatable": true,
    "stream": true
  },
  "problems.watch": {
    "since": 25,
    "repeatable": true,
    "stream": true
  },
  "profile.capture": {
    "since": 11
  },
  "profile.lines": {
    "since": 11,
    "repeatable": true
  },
  "profile.peek": {
    "since": 11,
    "repeatable": true
  },
  "profile.remove": {
    "since": 11
  },
  "profile.saved": {
    "since": 11
  },
  "profile.top": {
    "since": 11,
    "repeatable": true
  },
  "programs.find": {
    "repeatable": true
  },
  "review.keep": {},
  "review.keep_all": {
    "repeatable": true
  },
  "review.undo": {
    "since": 27
  },
  "review.watch": {
    "repeatable": true,
    "stream": true
  },
  "runs.append": {},
  "runs.attachment": {},
  "runs.claim": {
    "stream": true
  },
  "runs.compact": {},
  "runs.continue": {
    "stream": true
  },
  "runs.delegate": {
    "stream": true
  },
  "runs.finish": {},
  "runs.hold": {
    "stream": true
  },
  "runs.keep": {
    "repeatable": true
  },
  "runs.outcome": {
    "repeatable": true
  },
  "runs.progress": {},
  "runs.read": {
    "repeatable": true
  },
  "runs.report": {},
  "runs.result": {},
  "runs.retry": {
    "since": 23,
    "repeatable": true
  },
  "runs.spend": {},
  "runs.stop": {
    "params": {
      "keep": 27
    },
    "repeatable": true
  },
  "runs.take": {},
  "runs.wait": {
    "repeatable": true
  },
  "secrets.list": {
    "repeatable": true
  },
  "secrets.put": {},
  "secrets.remove": {},
  "server.memory": {
    "repeatable": true
  },
  "server.pairing.close": {
    "local": true
  },
  "server.pairing.confirm": {
    "local": true
  },
  "server.pairing.open": {
    "local": true
  },
  "server.pairing.reject": {
    "local": true
  },
  "server.pairing.remove": {
    "local": true
  },
  "server.pairing.request": {
    "stream": true
  },
  "server.pairing.watch": {
    "repeatable": true,
    "local": true,
    "stream": true
  },
  "server.rename": {},
  "server.stop": {
    "params": {
      "if_safe": 1,
      "if_saved": 8,
      "if_kept": 27
    },
    "local": true
  },
  "server.tailscale.disable": {
    "local": true
  },
  "server.tailscale.enable": {
    "local": true
  },
  "server.tailscale.logout": {
    "local": true
  },
  "server.tailscale.watch": {
    "repeatable": true,
    "stream": true
  },
  "server.version": {
    "repeatable": true
  },
  "server.watch": {
    "repeatable": true,
    "stream": true
  },
  "server.work": {
    "repeatable": true
  },
  "settings.set": {},
  "settings.watch": {
    "repeatable": true,
    "stream": true
  },
  "terminals.connect": {
    "params": {
      "stream_history": 39
    }
  },
  "terminals.input": {},
  "terminals.read": {
    "repeatable": true
  },
  "terminals.remove": {},
  "terminals.rename": {},
  "terminals.rerun": {},
  "terminals.start": {},
  "terminals.stop": {},
  "terminals.watch": {
    "repeatable": true,
    "stream": true
  },
  "terminals.write": {},
  "tests.follow": {
    "since": 13,
    "stream": true
  },
  "tests.list": {
    "since": 13,
    "repeatable": true
  },
  "tests.run": {
    "since": 11,
    "params": {
      "missed": 13
    }
  },
  "tools.call": {},
  "tools.list": {
    "repeatable": true
  },
  "tools.nest": {},
  "tools.run": {},
  "turns.list": {
    "repeatable": true
  },
  "turns.watch": {
    "repeatable": true,
    "stream": true
  },
  "usage.list": {
    "params": {
      "chat": 40
    },
    "repeatable": true
  },
  "work.list": {
    "repeatable": true
  },
  "work.watch": {
    "repeatable": true,
    "stream": true
  },
  "workspace.trust": {},
  "workspace.trusted": {
    "since": 19,
    "repeatable": true
  },
  "workspaces.add": {
    "repeatable": true
  },
  "workspaces.clone": {
    "since": 26,
    "repeatable": true,
    "stream": true
  },
  "workspaces.remove": {
    "repeatable": true
  },
  "workspaces.update": {
    "repeatable": true
  },
  "workspaces.watch": {
    "repeatable": true,
    "stream": true
  }
};

export const errorCodes = ["bad_request","denied","not_found","conflict","ended","canceled","invalid","id_in_use","last_pane","place_refused","invalid_sizes","already_open","internal"] as const;

export const api = {"revision":41,"oldestServer":0} as const;
