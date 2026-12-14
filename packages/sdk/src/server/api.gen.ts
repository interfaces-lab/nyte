// Generated from server/schema.json. Run `pnpm --dir packages/sdk generate`.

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
export type ApiCursor = string;
export type ApiJSON = unknown;
export type ApiJSONObject = { [k: string]: unknown };
export interface CanvasCanvases {
  canvases: CanvasView[];
}
export interface CanvasClientPreviewParams {
  chat: IdChat;
  run: IdRun;
  code: string;
  runtime: number;
  theme?: string;
}
export interface CanvasClientPreviewResult {
  image: string;
  heights: CanvasPreviewHeights;
  errors?: CanvasPreviewError[];
  console?: CanvasPreviewLog[];
  findings?: CanvasLayoutFinding[];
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
}
export interface CanvasClientRenderResult {
  errors?: string[];
  height?: number;
}
export interface CanvasDrawn {
  canvas: string;
  call: string;
  title: string;
  runtime: number;
  height?: number;
  revision: number;
  code: string;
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
export interface CanvasPreview {
  image: string;
  heights: CanvasPreviewHeights;
  errors?: CanvasPreviewError[];
  console?: CanvasPreviewLog[];
  findings?: CanvasLayoutFinding[];
}
export interface CanvasPreviewError {
  phase: string;
  message: string;
}
export interface CanvasPreviewHeights {
  chat: number;
  phone: number;
}
export interface CanvasPreviewLog {
  level: string;
  text: string;
}
export interface CanvasPreviewParams {
  chat: IdChat;
  run: IdRun;
  source: string;
  files?: { [k: string]: string };
  theme?: string;
}
export interface CanvasPreviewResult {
  errors?: string[];
  unavailable?: string;
  preview?: CanvasPreview;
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
  errors?: string[];
}
export interface CanvasView {
  canvas: string;
  call: string;
  title: string;
  runtime: number;
  height?: number;
  revision: number;
}
export type CapabilitiesAction = "open" | "snapshot" | "click" | "type" | "press" | "scroll" | "wait" | "console" | "capture" | "evaluate";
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
  chat: ChatsChatHeader;
  head?: IdEntry;
  turns: ChatsTurn[];
  runs: ChatsRunView[];
  earlier?: IdEntry;
  inbox: StoreItem[];
  waiting?: number;
  waiting_ids?: IdEntry[];
  live?: ChatsLive;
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
}
export type ChatsLiveKind = "text" | "thinking" | "tool" | "retry" | "compaction";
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
  from?: IdChat;
  end?: StoreEnd;
  answers?: StoreAnswers;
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
  parent?: IdChat;
  updated_at: string;
  sequence: StoreSequence;
  status?: StoreRunStatus;
  waiting?: number;
  archived?: boolean;
  unread?: boolean;
  side?: boolean;
  retrying?: boolean;
  tools?: ChatsToolKind[];
  model?: StoreModel;
  started_at?: string;
  error?: string;
  failure?: StoreFailure;
  new?: boolean;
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
  answers?: StoreAnswers;
  text?: string;
  clipped?: number;
  branch?: ChatsBranch;
  work: ChatsWork;
  answer?: ChatsReply;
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
export interface DesksBench {
  folder: string;
  tabs: DesksBenchTab[];
  layout?: DesksLayout;
}
export type DesksBenchKind = "terminal" | "changes" | "editor" | "file" | "browser" | "side";
export interface DesksBenchTab {
  id: string;
  kind: DesksBenchKind;
  terminal?: IdTerminal;
  owner?: DesksOwner;
  scope?: DesksScope;
  path?: string;
  preview?: boolean;
  url?: string;
  surface?: string;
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
export type DesksOwner = "user" | "job";
export interface DesksPatch {
  scope?: DesksScope;
  path?: string;
  preview?: boolean;
  url?: string;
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
export interface DesksScope {
  kind: DesksScopeKind;
  turn_id?: IdRun;
  oid?: string;
  base?: string;
}
export type DesksScopeKind = "uncommitted" | "staged" | "unstaged" | "thread" | "turn" | "commit";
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
export interface ExtensionsMCPServer {
  name: string;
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
  name: string;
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
}
export interface ExtensionsManifest {
  name: string;
  title?: string;
  version?: string;
  description?: string;
  tools?: ExtensionsTool[];
  commands?: ExtensionsCommand[];
  settings?: SettingsDeclaration[];
  prompts?: ExtensionsPrompt[];
  skills?: string[];
}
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
}
export type IdChat = string;
export type IdEntry = string;
export type IdPush = string;
export type IdRun = string;
export type IdTerminal = string;
export type IdWorkspace = string;
export type LanguageState = "starting" | "ready" | "failed" | "missing";
export interface LanguageStatus {
  name: string;
  root: string;
  state: LanguageState;
  message?: string;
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
export type ModelsMode = "fast" | "daybreak";
export interface ModelsModel {
  id: string;
  name: string;
  context_window: number;
  max_tokens: number;
  images?: boolean;
  thinking?: StoreThinking[];
  default_thinking?: StoreThinking;
  modes?: ModelsMode[];
  variant?: ModelsVariant;
  steer?: boolean;
  cost?: ModelsCost;
  status?: string;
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
  options?: StoreOption[];
}
export type ModelsStepType = "open" | "paste" | "choose" | "waiting" | "done" | "failed";
export interface ModelsVariant {
  base: string;
  modes: ModelsMode[];
}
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
export interface PortsForward {
  ticket: string;
  expires: string;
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
export type PushEnvironment = "sandbox" | "production";
export interface PushRegistered {
  device: string;
  name: string;
  topic: string;
  environment: PushEnvironment;
  alerts?: boolean;
  activity?: boolean;
  start?: boolean;
  foreground?: boolean;
  updated_at: string;
}
export interface PushTried {
  device: string;
  name: string;
  sent?: boolean;
  error?: string;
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
  section?: string;
  type: SettingsType;
  default?: ApiJSON;
  choices?: SettingsChoice[];
  min?: number;
  max?: number;
}
export interface SettingsSetting {
  id: string;
  title: string;
  description?: string;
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
export type SettingsType = "switch" | "text" | "number" | "integer" | "choice" | "secret";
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
  answers?: StoreAnswers;
  files?: StoreFile[];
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
export interface StoreOption {
  id: string;
  label: string;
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
export type StoreSequence = string;
export interface StoreSide {
  chat: IdChat;
  entry?: IdEntry;
}
export type StoreThinking = "off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max";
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
  snapshot?: string;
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
  root: string;
  folders: string[];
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
export interface WorkspaceListed {
  cursor: ApiCursor;
  root: string;
  files: string[];
  ignored: string[];
  truncated?: boolean;
}
export interface WorkspaceMatch {
  line: number;
  column: number;
  length: number;
  text: string;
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
}
export interface WorkspaceRevision {
  version: number;
  text: string;
  origin?: string;
  disk: string;
  dirty?: boolean;
  conflict?: boolean;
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
  "canvas.preview": {
    params: CanvasPreviewParams;
    result: CanvasPreviewResult;
  };
  "canvas.read": {
    params: {
      chat: IdChat;
      canvas: string;
    };
    result: CanvasDrawn;
  };
  "canvas.render": {
    params: CanvasRenderParams;
    result: CanvasRenderResult;
  };
  "canvas.watch": {
    params: {
      chat: IdChat;
    };
    events: CanvasCanvases;
    result: {};
  };
  "catalog.read": {
    params: {
      folder?: string;
    };
    result: ResourcesCatalog;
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
    };
    result: {};
  };
  "chats.delete": {
    params: {
      chat: IdChat;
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
  "chats.title": {
    params: {
      chat: IdChat;
      title: string;
    };
    result: {
      titled: boolean;
    };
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
  "desks.change": {
    params: {
      desk: string;
      base?: number;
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
  "desks.list": {
    params: {};
    result: DesksDeskList;
  };
  "desks.move": {
    params: {
      desk: string;
      index: number;
    };
    result: {};
  };
  "desks.remove": {
    params: {
      desk: string;
    };
    result: {};
  };
  "desks.rename": {
    params: {
      desk: string;
      label: string;
    };
    result: {};
  };
  "desks.watch": {
    params: {};
    events: DesksDeskList;
    result: {};
  };
  "documents.change": {
    params: {
      folder: string;
      path: string;
      version: number;
      changes: WorkspaceEdit[];
      origin?: string;
    };
    result: {
      version: number;
    };
  };
  "documents.open": {
    params: {
      folder: string;
      path: string;
    };
    events: WorkspaceRevision;
    result: {};
  };
  "documents.read": {
    params: {
      folder: string;
      path: string;
    };
    result: WorkspaceRevision;
  };
  "documents.reload": {
    params: {
      folder: string;
      path: string;
      merge?: boolean;
    };
    result: {
      version: number;
    };
  };
  "documents.save": {
    params: {
      folder: string;
      path: string;
      overwrite?: boolean;
    };
    result: {
      cursor: ApiCursor;
      version: string;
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
      folder: string;
      from: string;
      to: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.follow": {
    params: {
      folder: string;
      path: string;
      base64?: boolean;
      version?: string;
    };
    events: WorkspaceContent;
    result: {};
  };
  "files.list": {
    params: {
      folder: string;
    };
    result: WorkspaceListed;
  };
  "files.mkdir": {
    params: {
      folder: string;
      path: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.move": {
    params: {
      folder: string;
      from: string;
      to: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.read": {
    params: {
      folder: string;
      path: string;
      base64?: boolean;
    };
    result: WorkspaceContent;
  };
  "files.remove": {
    params: {
      folder: string;
      paths: string[];
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "files.search": {
    params: {
      folder: string;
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
      path: string;
    };
    result: WorkspaceStat;
  };
  "files.watch": {
    params: {
      folder: string;
    };
    events: WorkspaceFilesChange;
    result: {};
  };
  "files.write": {
    params: {
      folder: string;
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
      folder: string;
      path: string;
    };
    result: {
      ranges: WorkspaceRange[];
      commits: WorkspaceCommit[];
    };
  };
  "git.blob": {
    params: {
      folder: string;
      id: string;
    };
    result: {
      blob: WorkspaceSide;
    };
  };
  "git.branch": {
    params: {
      folder: string;
      name: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.changes": {
    params: {
      folder: string;
      old: string;
      new: string;
      ignore_whitespace?: boolean;
    };
    result: {
      files: WorkspaceChanged[];
    };
  };
  "git.checkout": {
    params: {
      folder: string;
      branch: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.commit": {
    params: {
      folder: string;
      message: string;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.discard": {
    params: {
      folder: string;
      paths: string[];
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.file": {
    params: {
      folder: string;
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
      folder: string;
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
      folder: string;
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
      folder: string;
      id: IdPush;
    };
    result: WorkspacePush;
  };
  "git.refs": {
    params: {
      folder: string;
    };
    result: {
      head?: string;
      branch?: string;
      branches: WorkspaceBranch[];
      remotes: string[];
    };
  };
  "git.stage": {
    params: {
      folder: string;
      paths: string[];
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.status": {
    params: {
      folder: string;
    };
    result: WorkspaceChange;
  };
  "git.unstage": {
    params: {
      folder: string;
      paths: string[];
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "git.watch": {
    params: {
      folder: string;
    };
    events: WorkspaceChange;
    result: {};
  };
  "github.create_pull_request": {
    params: {
      folder: string;
      title?: string;
      body?: string;
      draft?: boolean;
    };
    result: WorkspacePullRequestOpened;
  };
  "github.status": {
    params: {
      folder: string;
    };
    result: WorkspaceGitHub;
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
  "inbox.remove": {
    params: {
      chat: IdChat;
      item: IdEntry;
    };
    result: {};
  };
  "language.diagnostics": {
    params: {
      folder: string;
      path: string;
    };
    events: {
      diagnostics: ApiJSONObject[];
    };
    result: {};
  };
  "language.request": {
    params: {
      folder: string;
      path: string;
      method: string;
      params: ApiJSONObject;
    };
    result: {
      result: unknown;
    };
  };
  "language.status": {
    params: {
      folder: string;
      path: string;
    };
    result: {
      servers: LanguageStatus[];
    };
  };
  "language.tokens": {
    params: {
      folder: string;
      path: string;
    };
    result: {
      types: string[];
      modifiers: string[];
      data: number[];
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
  "mcp.list": {
    params: {};
    result: {
      servers: ExtensionsMCPView[];
    };
  };
  "mcp.login": {
    params: {
      id: string;
      name: string;
      browser?: string;
    };
    events: ModelsStep;
    result: {};
  };
  "mcp.reconnect": {
    params: {
      name: string;
    };
    result: {};
  };
  "mcp.remove": {
    params: {
      name: string;
    };
    result: {};
  };
  "mcp.report": {
    params: {
      name: string;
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
  "models.list": {
    params: {};
    result: ModelsView;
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
  "models.refresh": {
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
  "models.watch": {
    params: {};
    events: ModelsView;
    result: {};
  };
  "ports.forward": {
    params: {
      port: number;
      host?: string;
    };
    result: PortsForward;
  };
  "ports.list": {
    params: {};
    result: PortsListening;
  };
  "ports.watch": {
    params: {};
    events: PortsListening;
    result: {};
  };
  "push.devices": {
    params: {};
    result: {
      devices: PushRegistered[];
    };
  };
  "push.foreground": {
    params: {};
    events: {};
    result: {};
  };
  "push.register": {
    params: {
      topic: string;
      environment: PushEnvironment;
      token?: string;
      activity_token?: string;
      start_token?: string;
      attributes_type?: string;
      attributes?: ApiJSONObject;
    };
    result: {};
  };
  "push.test": {
    params: {};
    result: {
      devices: PushTried[];
    };
  };
  "push.unregister": {
    params: {};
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
      after: IdEntry;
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
  "runs.result": {
    params: {
      run: IdRun;
      call: string;
      text: string;
      outcome?: ChatsOutcome;
      edits?: ChatsWrite[];
    };
    result: {
      entry: ChatsEntry;
    };
  };
  "runs.stop": {
    params: {
      chat: IdChat;
      run: IdRun;
      force?: boolean;
    };
    result: {};
  };
  "runs.take": {
    params: {
      run: IdRun;
      after: IdEntry;
      wait?: boolean;
    };
    result: {
      entries: ChatsEntry[];
    };
  };
  "secrets.list": {
    params: {};
    result: {
      secrets: SecretsSecret[];
    };
  };
  "secrets.put": {
    params: {
      name: string;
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
    };
  };
  "server.stop": {
    params: {};
    result: {};
  };
  "server.tailscale.disable": {
    params: {};
    result: TailscaleStatus;
  };
  "server.tailscale.enable": {
    params: {
      hostname?: string;
    };
    result: TailscaleStatus;
  };
  "server.tailscale.logout": {
    params: {};
    result: TailscaleStatus;
  };
  "server.tailscale.status": {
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
    };
    result: {};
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
    };
    result: {};
  };
  "terminals.attach": {
    params: {
      id: IdTerminal;
      after?: number;
      epoch?: number;
    };
    events: TerminalsOutput;
    result: {};
  };
  "terminals.connect": {
    params: {};
    result: TerminalsTicket;
  };
  "terminals.input": {
    params: {
      id: IdTerminal;
      parts: TerminalsInputPart[];
    };
    result: TerminalsTyped;
  };
  "terminals.list": {
    params: {
      chat?: IdChat;
    };
    result: TerminalsListed;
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
  "terminals.resize": {
    params: {
      id: IdTerminal;
      columns: number;
      rows: number;
    };
    result: {
      cursor: ApiCursor;
    };
  };
  "terminals.start": {
    params: {
      id: IdTerminal;
      folder: string;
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
    };
    result: ChatsTurns;
  };
  "turns.watch": {
    params: {
      chat: IdChat;
    };
    events: ChatsChange;
    result: {};
  };
  "usage.list": {
    params: {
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
  "workspaces.add": {
    params: {
      id: IdWorkspace;
      path: string;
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
  "workspaces.list": {
    params: {};
    result: WorkspacesWorkspaceList;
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
    "canvas.preview": {
      params: CanvasClientPreviewParams;
      result: CanvasClientPreviewResult;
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
  mcp: {
    "mcp.login": {
      params: {
        id: string;
        name: string;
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
        name: string;
      };
      result: {};
    };
  };
  models: {
    "models.refresh": {
      params: {};
      result: {};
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

export interface MethodFacts {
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
  "canvas.preview": {},
  "canvas.read": {
    "repeatable": true
  },
  "canvas.render": {},
  "canvas.watch": {
    "repeatable": true,
    "stream": true
  },
  "catalog.read": {
    "repeatable": true
  },
  "catalog.watch": {
    "repeatable": true,
    "stream": true
  },
  "chats.archive": {
    "repeatable": true,
    "ordered": true
  },
  "chats.compact": {
    "repeatable": true
  },
  "chats.create": {
    "repeatable": true,
    "ordered": true
  },
  "chats.delete": {
    "repeatable": true,
    "ordered": true
  },
  "chats.edit": {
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
  "chats.title": {},
  "chats.update": {
    "ordered": true
  },
  "chats.watch": {
    "repeatable": true,
    "stream": true
  },
  "commands.list": {
    "repeatable": true
  },
  "commands.run": {},
  "desks.change": {
    "ordered": true
  },
  "desks.create": {
    "repeatable": true,
    "ordered": true
  },
  "desks.list": {
    "repeatable": true
  },
  "desks.move": {
    "repeatable": true,
    "ordered": true
  },
  "desks.remove": {
    "repeatable": true,
    "ordered": true
  },
  "desks.rename": {
    "repeatable": true,
    "ordered": true
  },
  "desks.watch": {
    "repeatable": true,
    "stream": true
  },
  "documents.change": {},
  "documents.open": {
    "repeatable": true,
    "stream": true
  },
  "documents.read": {
    "repeatable": true
  },
  "documents.reload": {},
  "documents.save": {},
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
    "repeatable": true
  },
  "files.mkdir": {},
  "files.move": {},
  "files.read": {
    "repeatable": true
  },
  "files.remove": {},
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
  "git.checkout": {},
  "git.commit": {},
  "git.discard": {},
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
    "repeatable": true
  },
  "git.refs": {
    "repeatable": true
  },
  "git.stage": {},
  "git.status": {
    "repeatable": true
  },
  "git.unstage": {},
  "git.watch": {
    "repeatable": true,
    "stream": true
  },
  "github.create_pull_request": {
    "repeatable": true
  },
  "github.status": {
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
  "inbox.remove": {
    "repeatable": true
  },
  "language.diagnostics": {
    "repeatable": true,
    "stream": true
  },
  "language.request": {},
  "language.status": {
    "repeatable": true
  },
  "language.tokens": {
    "repeatable": true
  },
  "mcp.add": {},
  "mcp.answer": {},
  "mcp.cancel": {},
  "mcp.list": {
    "repeatable": true
  },
  "mcp.login": {
    "repeatable": true,
    "stream": true
  },
  "mcp.reconnect": {},
  "mcp.remove": {},
  "mcp.report": {},
  "mcp.watch": {
    "repeatable": true,
    "stream": true
  },
  "models.add_provider": {},
  "models.list": {
    "repeatable": true
  },
  "models.offered": {},
  "models.probe": {},
  "models.refresh": {},
  "models.set_default": {},
  "models.set_enabled": {},
  "models.set_listing": {},
  "models.set_listings": {},
  "models.watch": {
    "repeatable": true,
    "stream": true
  },
  "ports.forward": {},
  "ports.list": {
    "repeatable": true
  },
  "ports.watch": {
    "repeatable": true,
    "stream": true
  },
  "push.devices": {
    "repeatable": true
  },
  "push.foreground": {
    "repeatable": true,
    "stream": true
  },
  "push.register": {
    "repeatable": true
  },
  "push.test": {},
  "push.unregister": {
    "repeatable": true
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
  "runs.finish": {},
  "runs.hold": {
    "stream": true
  },
  "runs.progress": {},
  "runs.read": {
    "repeatable": true
  },
  "runs.result": {},
  "runs.stop": {
    "repeatable": true
  },
  "runs.take": {},
  "secrets.list": {
    "repeatable": true
  },
  "secrets.put": {},
  "secrets.remove": {},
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
  "server.tailscale.status": {
    "repeatable": true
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
  "settings.set": {},
  "settings.watch": {
    "repeatable": true,
    "stream": true
  },
  "terminals.attach": {
    "stream": true
  },
  "terminals.connect": {},
  "terminals.input": {},
  "terminals.list": {
    "repeatable": true
  },
  "terminals.read": {
    "repeatable": true
  },
  "terminals.remove": {},
  "terminals.rename": {},
  "terminals.rerun": {},
  "terminals.resize": {},
  "terminals.start": {},
  "terminals.stop": {},
  "terminals.watch": {
    "repeatable": true,
    "stream": true
  },
  "terminals.write": {},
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
  "workspaces.add": {
    "repeatable": true
  },
  "workspaces.list": {
    "repeatable": true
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

export const schemaHash = "cda651e292f2";
