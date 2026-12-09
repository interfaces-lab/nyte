// Generated from server/schema.json. Run `pnpm --dir packages/sdk generate`.

export interface ActivityAct {
  action?: string;
  text?: string;
}
export interface ActivityAction {
  id: string;
  label: string;
}
export type ActivityKind = "permission" | "question" | "auth";
export interface ActivityListed {
  records: ActivityRecord[];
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
}
export type ActivityState = "idle" | "working" | "done" | "blocked" | "error";
export type ApiCursor = string;
export type ApiJSONObject = { [k: string]: unknown };
export interface BrokerTool {
  name: string;
  description: string;
  input: ApiJSONObject;
}
export interface ChatsAttachment {
  path: string;
}
export interface ChatsBranch {
  index: number;
  count: number;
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
  snapshot?: boolean;
  chat?: ChatsChatHeader;
  head?: IdEntry;
  turns?: ChatsTurn[];
  runs?: ChatsRunView[];
  earlier?: IdEntry;
  inbox?: StoreItem[];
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
  parent?: StoreParent;
  context?: number;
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
}
export interface ChatsEntry {
  id: IdEntry;
  number: number;
  parent?: IdEntry;
  run: IdRun;
  created_at: string;
  message: ChatsMessage;
  after?: string;
}
export interface ChatsListChange {
  snapshot?: boolean;
  chats: ChatsRow[];
  more?: boolean;
}
export interface ChatsListPage {
  chats: ChatsRow[];
  more?: boolean;
}
export interface ChatsLive {
  run: IdRun;
  whole?: boolean;
  items: ChatsLiveItem[];
}
export interface ChatsLiveItem {
  id: string;
  kind: ChatsLiveKind;
  offset: number;
  text: string;
  fresh?: boolean;
}
export type ChatsLiveKind = "text" | "thinking" | "tool";
export interface ChatsMark {
  sequence: StoreSequence;
  chat: IdChat;
}
export interface ChatsMessage {
  role: ChatsRole;
  parts: ChatsPart[];
  call?: string;
  name?: string;
  outcome?: ChatsOutcome;
  edits?: ChatsEdit[];
  from?: IdChat;
  usage?: StoreUsage;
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
  id: IdEntry;
  text: string;
  clipped?: number;
}
export type ChatsRole = "user" | "assistant" | "tool" | "compaction";
export interface ChatsRow {
  id: IdChat;
  title: string;
  folder?: string;
  parent?: IdChat;
  updated_at: string;
  sequence: StoreSequence;
  status?: StoreRunStatus;
  waiting?: number;
}
export interface ChatsRunView {
  id: IdRun;
  status?: StoreRunStatus;
  error?: string;
  created_at: string;
  ended_at?: string;
  before?: string;
  after?: string;
  changes?: ChatsCard;
  usage?: StoreUsage;
  partial?: boolean;
}
export interface ChatsStep {
  key: string;
  entry: IdEntry;
  kind: ChatsStepKind;
  text?: string;
  clipped?: number;
  name?: string;
  label?: string;
  result?: IdEntry;
  outcome?: ChatsOutcome;
  edits?: ChatsEditView[];
  more_edits?: number;
}
export type ChatsStepKind = "text" | "thinking" | "tool" | "compaction";
export interface ChatsTree {
  head?: IdEntry;
  nodes: ChatsNode[];
}
export interface ChatsTurn {
  id: IdEntry;
  run: IdRun;
  from?: IdChat;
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
export interface ChatsWork {
  steps?: number;
  calls?: number;
  failed?: number;
  last?: string;
  compacted?: boolean;
}
export interface ChatsWorkChange {
  snapshot?: boolean;
  head?: IdEntry;
  steps?: ChatsStep[];
  earlier?: string;
  live?: ChatsLive;
}
export interface ChatsWrite {
  path: string;
  old_text?: string;
  new_text?: string;
}
export type IdChat = string;
export type IdEntry = string;
export type IdPush = string;
export type IdRun = string;
export type IdTerminal = string;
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
export type ModelsAction = "models.refresh" | "accounts.select" | "accounts.rename" | "accounts.remove" | "accounts.login" | "accounts.answer" | "accounts.cancel";
export interface ModelsGlance {
  connected: boolean;
  default: StoreDefault;
  providers: ModelsSigned[];
}
export interface ModelsLimits {
  plan?: string;
  windows: ModelsWindow[];
  observed_at: number;
}
export interface ModelsModel {
  id: string;
  name: string;
  context_window: number;
  max_tokens: number;
  images?: boolean;
  thinking?: StoreThinking[];
  status?: string;
}
export interface ModelsProvider {
  id: string;
  name: string;
  agent?: boolean;
  configured: boolean;
  sign_in: ModelsSignIn[];
  accounts: ModelsAccount[];
  limits?: ModelsLimits;
  models: ModelsModel[];
}
export interface ModelsRequest {
  id: string;
  action: ModelsAction;
  provider?: string;
  account?: string;
  label?: string;
  method?: string;
  browser?: string;
  login?: string;
  value?: string;
}
export interface ModelsSignIn {
  method: string;
  name: string;
  subscription?: boolean;
}
export interface ModelsSigned {
  id: string;
  name: string;
  agent?: boolean;
  configured: boolean;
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
export interface ModelsView {
  connected: boolean;
  providers: ModelsProvider[];
  default: StoreDefault;
  listings: StoreListing[];
}
export interface ModelsWindow {
  id: string;
  label: string;
  used_percent: number;
  resets_at?: number;
  window_minutes?: number;
}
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
export interface ResourcesCatalog {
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
export type ResourcesScope = "user" | "ancestor" | "project";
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
  parent?: StoreParent;
  created_at: string;
  updated_at: string;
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
  from?: IdChat;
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
  created_at: string;
  ended_at?: string;
  before?: string;
  after?: string;
  changes?: StoreChanges;
  usage?: StoreUsage;
}
export type StoreRunStatus = "queued" | "running" | "stopping" | "completed" | "failed" | "stopped";
export type StoreSequence = string;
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
export interface TerminalsListed {
  cursor: ApiCursor;
  snapshot?: boolean;
  terminals: TerminalsTerminal[];
  removed: IdTerminal[];
}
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
export interface WorkspaceBranch {
  name: string;
  commit: string;
  upstream?: string;
}
export interface WorkspaceChange {
  cursor: ApiCursor;
  snapshot?: boolean;
  repository?: WorkspaceRepository;
  files: WorkspaceFile[];
  removed: string[];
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
  path: string;
  status: string;
  index?: string;
  worktree?: string;
  conflict?: string;
  from?: string;
}
export interface WorkspaceFound {
  path: string;
  matches: WorkspaceMatch[];
}
export interface WorkspaceListed {
  cursor: ApiCursor;
  snapshot?: boolean;
  root: string;
  files: string[];
  ignored: string[];
  removed: string[];
  truncated?: boolean;
}
export interface WorkspaceMatch {
  line: number;
  column: number;
  length: number;
  text: string;
}
export type WorkspaceOutcome = "pushed" | "up_to_date" | "rejected" | "failed" | "unknown";
export interface WorkspacePosition {
  line: number;
  character: number;
}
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
  snapshot?: boolean;
  text?: string;
  changes?: WorkspaceEdit[];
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
export interface WorkspaceUpstream {
  name: string;
  ahead: number;
  behind: number;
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
      text?: string;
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
      before?: ChatsMark;
      parent?: IdChat;
    };
    result: ChatsListPage;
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
  "chats.update": {
    params: {
      chat: IdChat;
      title?: string;
      model?: StoreModel;
      thinking?: StoreThinking;
    };
    result: {};
  };
  "chats.watch": {
    params: {};
    events: ChatsListChange;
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
    };
    result: {};
  };
  "engine.reply": {
    params: {
      id: string;
      error?: string;
    };
    result: {};
  };
  "engine.serve": {
    params: {};
    events: ModelsRequest;
    result: {};
  };
  "engine.step": {
    params: {
      id: string;
      step: ModelsStep;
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
      before?: string;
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
  "files.watch": {
    params: {
      folder: string;
      after?: ApiCursor;
    };
    events: WorkspaceListed;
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
      before: string;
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
  "git.restore": {
    params: {
      folder: string;
      to: string;
      from?: string;
    };
    result: {
      cursor: ApiCursor;
      before: string;
      restored: string[];
      kept: string[];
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
      after?: ApiCursor;
    };
    events: WorkspaceChange;
    result: {};
  };
  "inbox.deliver": {
    params: {
      chat: IdChat;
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
  "models.list": {
    params: {};
    result: ModelsView;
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
  "models.set_listing": {
    params: {
      model: StoreModel;
      hidden?: boolean;
      starred?: boolean;
    };
    result: {};
  };
  "models.watch": {
    params: {};
    events: ModelsGlance;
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
    };
    result: {
      run?: StoreRun;
    };
  };
  "runs.finish": {
    params: {
      run: IdRun;
      error?: string;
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
      text: string;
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
    params: {
      name?: string;
    };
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
    };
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
      after?: ApiCursor;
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
    params: {};
    result: {
      tools: BrokerTool[];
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
  "work.list": {
    params: {
      chat: IdChat;
      turn: IdEntry;
      before?: string;
    };
    result: ChatsWorkChange;
  };
  "work.watch": {
    params: {
      chat: IdChat;
      turn: IdEntry;
      before?: string;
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
  "activity.notify": {
    "stream": true
  },
  "activity.watch": {
    "repeatable": true,
    "stream": true
  },
  "blobs.read": {},
  "blobs.write": {},
  "catalog.read": {
    "repeatable": true
  },
  "catalog.watch": {
    "repeatable": true,
    "stream": true
  },
  "chats.compact": {
    "repeatable": true
  },
  "chats.create": {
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
  "chats.update": {
    "ordered": true
  },
  "chats.watch": {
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
  "engine.reply": {},
  "engine.serve": {
    "stream": true
  },
  "engine.step": {},
  "entries.list": {
    "repeatable": true
  },
  "entries.read": {
    "repeatable": true
  },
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
  "files.watch": {
    "repeatable": true,
    "stream": true
  },
  "files.write": {},
  "git.blame": {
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
  "git.restore": {},
  "git.stage": {},
  "git.status": {
    "repeatable": true
  },
  "git.unstage": {},
  "git.watch": {
    "repeatable": true,
    "stream": true
  },
  "inbox.deliver": {
    "repeatable": true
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
  "models.list": {
    "repeatable": true
  },
  "models.refresh": {},
  "models.set_default": {},
  "models.set_listing": {},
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
  "terminals.attach": {
    "stream": true
  },
  "terminals.list": {
    "repeatable": true
  },
  "terminals.read": {
    "repeatable": true
  },
  "terminals.remove": {},
  "terminals.resize": {},
  "terminals.start": {},
  "terminals.stop": {},
  "terminals.watch": {
    "repeatable": true,
    "stream": true
  },
  "terminals.write": {},
  "tools.call": {},
  "tools.list": {},
  "tools.run": {},
  "turns.list": {
    "repeatable": true
  },
  "turns.watch": {
    "repeatable": true,
    "stream": true
  },
  "work.list": {
    "repeatable": true
  },
  "work.watch": {
    "repeatable": true,
    "stream": true
  },
  "workspace.trust": {}
};

export const errorCodes = ["bad_request","denied","not_found","conflict","ended","canceled","internal"] as const;

export const schemaHash = "bdda884c7262";
