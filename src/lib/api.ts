// Typed wrapper over the Rust backend (src-tauri). Field names mirror the serde camelCase structs.
import { Channel, invoke } from "@tauri-apps/api/core";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { call, on, isRemote, uploadFile } from "./transport";
import { SLIDES } from "./variant";
import { viewedFileFor } from "../slides/viewed";

/** `lead-file://changed` payload: a file in the 총괄 folder finished changing */
export type LeadFileChanged = {
  projectId: string;
  /** relative to the 총괄 folder */
  path: string;
  /** "mtimeNs:size" | "git:<sha>" | "missing" */
  stamp: string;
  exists: boolean;
};

/** `deck-live://update` payload: a member's deckcraft engine changed its open deck (src-tauri/src/live_deck.rs) */
export type DeckLiveEvent = {
  projectId: string;
  agentId: string;
  /** the member works in the 총괄's own folder */
  lead: boolean;
  /** the engine's open file, relative to the 총괄 folder (null: not saved yet, or elsewhere) */
  doc: string | null;
  /** the slide the engine is on (0-based) and its selected shapes (a new shape is selected) */
  slide: number | null;
  shapes: number[];
  slides: number | null;
  at: number;
};

export type Role = "lead" | "mgr" | "worker";
export type AgentStatus = "work" | "wait" | "block" | "done" | "off";
export type Stage = "queued" | "running" | "review" | "done" | "failed";
export type PresetName = "save" | "bal" | "power" | "custom";

export type Effort = "" | "low" | "medium" | "high" | "xhigh" | "max";

export type Provider = "claude" | "codex" | "antigravity";

/** One AI for a role (Prism Slides' own choice) */
export interface AiPick {
  agent: Provider;
  /** alias or full id; "" = that program's default model */
  model: string;
  effort: Effort;
}

/** Prism Slides only: 총괄 AI, and 작업자 AI (`workers` null = 총괄과 같게). 팀장은 항상 총괄과 같다 */
export interface SlidesAi {
  lead: AiPick;
  workers?: AiPick | null;
}

export interface RoleConfig {
  agent: Provider;
  /** alias ("opus") or full id ("claude-opus-5-5") */
  model: string;
  effort: Effort;
  max: number;
}

export interface TeamConfig {
  preset: PresetName;
  lead: RoleConfig;
  managers: RoleConfig;
  workers: RoleConfig;
  concurrent: number;
  permissionMode: "default" | "acceptEdits" | "bypassPermissions";
  isolate: boolean;
  /** work in a copy on a team branch; the original folder is never touched (results leave as a PR) */
  safe: boolean;
  /** the 총괄 merges finished work into the team branch itself (asks only on a clash or failing check) */
  autoMerge: boolean;
  /** a stuck 작업자 may ask a stronger Claude (the 팀장, or the 총괄 without one) for advice */
  advisor: boolean;
  /** members may open and drive Chrome (Claude in Chrome; chrome-devtools MCP for Codex and Antigravity) */
  chrome: boolean;
}

/** Prism Slides 첫 화면: 최근에 연 작업 폴더 */
export interface RecentFolder {
  path: string;
  name: string;
  /** false: the folder is gone (shown faded) */
  exists: boolean;
}

/** a file in a work folder (its top level): a deck or a reference file */
export interface FolderDoc {
  name: string;
  path: string;
  kind: "deck" | "material";
  size: number;
}

/** Prism Slides: the message to the 총괄 says which file the person is looking at */
function withViewedFile(projectId: string, text: string): string {
  const viewed = viewedFileFor(projectId);
  return viewed ? `[지금 보는 파일: ${viewed}]\n${text}` : text;
}

export interface Project {
  id: string;
  name: string;
  path: string;
  isGit: boolean;
  team: TeamConfig;
  lastOpened: number;
  /** what every AI on this team should know, written by the user */
  knowledge: string;
  /** brought in from outside the workspace folder */
  linked?: boolean;
}

export interface StorageInfo {
  /** work folders on disk (the 총괄's included) */
  copies: number;
  copiesBytes: number;
  /** the shared build folder */
  buildBytes: number;
  /** folders the cleanup would delete now */
  reclaimable: number;
  reclaimableBytes: number;
}

/** one kept version of 발표자료.pptx */
export interface DeckVersion {
  id: string;
  /** bytes */
  size: number;
  /** when this version was made (ms since 1970) */
  at: number;
}

/** kept versions of 발표자료.pptx, newest first: back = 한 단계 전으로 targets, forward = 다시 앞으로 targets */
export interface DeckHistory {
  back: DeckVersion[];
  forward: DeckVersion[];
}

export interface CleanupReport {
  removed: number;
  freedBytes: number;
}

export interface WorktreeInfo {
  path: string;
  branch: string | null;
  isMain: boolean;
}

/** a call to an outside editor's MCP tool, with its small arguments (ids, slide numbers…);
 * an object argument comes as `{ keys: [...] }` (which properties it touches) */
export interface EngineCall {
  engine: "figcraft" | "deckcraft";
  tool: string;
  input: Record<string, unknown>;
}

export interface Activity {
  at: number;
  text: string;
  engine?: EngineCall;
}

export interface Agent {
  id: string;
  name: string;
  role: Role;
  /** 화면에서만: 이 팀원이 속한 프로젝트 id (스냅샷을 받을 때 붙인다. 고른 털색을 찾는 데 쓴다) */
  projectId?: string;
  kind: Provider;
  model: string;
  effort: Effort;
  status: AgentStatus;
  taskId: string | null;
  parentId: string | null;
  ptyId: number | null;
  cwd: string;
  branch: string | null;
  sessionId: string;
  costUsd: number;
  startedAt: number;
  statusSince: number;
  lastNote: string | null;
  /** runs without a terminal: show its conversation (agentTranscript) instead */
  structured: boolean;
  /** recent tool activity, newest last */
  activity: Activity[];
  /** what it's thinking right now (tail of its streamed reasoning), while a turn runs */
  thought?: string | null;
  /** when it last showed any sign of life — tells "slow" from "stuck" */
  lastActive?: number;
  /** when the tool it runs now started (a long command is waiting, not broken) */
  toolSince?: number | null;
  /** its `stuck` is a usage limit (judged by the backend): a wait until it resets, not a breakdown */
  limitWait?: boolean;
  /** why it looks stuck (long silence, or its process ended unexpectedly): offer "멈추고 다시" */
  stuck?: string | null;
  /** a 작업자 resting in the lounge between cards (session closed, takes the next card) — since when */
  restSince?: number | null;
}

export interface Task {
  id: string;
  title: string;
  goal: string;
  /** slide numbers (1-based) the card names, e.g. [3, 4] for "3~4장" */
  slides?: number[];
  files: string[];
  doneWhen: string[];
  requestedBy: string;
  assignee: string | null;
  role: "mgr" | "worker";
  model: string | null;
  stage: Stage;
  summary: string | null;
  branch: string | null;
  base: string | null;
  createdAt: number;
  updatedAt: number;
  /** a follow-up ("이어서"): the card this one continues, by the same member */
  followOf: string | null;
  /** the assignee's name, kept after a finished member is cleared from the team */
  who?: string | null;
  /** the checks (tests, build) the report said it ran; null: none were told */
  check?: "passed" | "failed" | null;
  /** screen captures the report named: image paths inside the member's work copy */
  shots?: string[];
  /** the commit that brought this card's work in when the user applied it (되돌리기 takes it back) */
  applied?: string | null;
  /** the user took the applied work back */
  undone?: boolean;
  /** when its member started on it (the clock for the time-left estimate) */
  startedAt?: number | null;
  /** when its member reported it: with `startedAt`, how long a card took */
  reportedAt?: number | null;
  /** how far along its member says it is (the `progress` tool), while it runs */
  progress?: Progress | null;
}

/** A member's own word on how far its card is */
export interface Progress {
  /** 0–100 */
  percent: number;
  note: string | null;
  at: number;
}

export interface Escalation {
  agentId: string;
  taskId: string | null;
  /** agent ids from the asker up to the lead */
  path: string[];
  options: string[];
  answer: string | null;
}

export interface Permission {
  agentId: string;
  tool: string;
  detail: string;
  answer: "allow" | "always" | "deny" | "timeout" | null;
  /** the boss deciding it first (팀장 / 총괄); null = it's waiting for the user */
  decider?: string | null;
  /** who answered ("사용자", "팀장 A"…) */
  decidedBy?: string | null;
}

export interface ChatMsg {
  id: number;
  /** "report": the 총괄's reply to a worker's report (taskIds[0] is that card) */
  kind: "me" | "lead" | "report" | "escalation" | "permission" | "system" | "divider" | "notice";
  /** a "report" answering several reports at once: those cards (shown as one card) */
  batch?: string[];
  text: string;
  taskIds: string[];
  at: number;
  escalation: Escalation | null;
  permission: Permission | null;
  /** a "notice" line: each card's own word ("끝났어요" | "적용했어요" | "안 됐어요" | "고장"), same order as taskIds */
  marks?: { task: string; word: string }[];
}

export interface LogEvent {
  at: number;
  text: string;
  tone: "block" | null;
}

/** one item in a line (총괄·팀장): a person's message, a card report, or a fault notice */
export interface WaitingItem {
  /** the chat message of a person's message (0 for reports and notices) */
  msgId: number;
  /** who it is for: "lead" or a 팀장's id */
  to: string;
  /** "user" | "report" | "notice" */
  kind: string;
  /** the first line, short */
  summary: string;
  /** when it came, ms */
  at: number;
  /** 1 = next in line for `to` */
  position: number;
}

export interface TeamSnapshot {
  projectId: string;
  projectName: string;
  cwd: string;
  branch: string | null;
  /** safe mode: the original folder's branch the team branch was cut from ("main"…); null = works in place */
  home: string | null;
  team: TeamConfig;
  agents: Agent[];
  tasks: Task[];
  /** finished cards sent without their goal, done-when and files: `taskDetail` gives them whole */
  lightTasks?: string[];
  chat: ChatMsg[];
  /** the PPTX tab's own conversation (apart from the 총괄's `chat`). Missing in demo snapshots */
  deckChat?: ChatMsg[];
  /** everything waiting in the 총괄's (and a 팀장's) line, in order: the chat's "대기 중" marks and the live screen's line */
  waiting?: WaitingItem[];
  /** the PPTX tab's AI once it has started (not one of `agents`) */
  deck?: Agent | null;
  events: LogEvent[];
  costUsd: number;
  /** tokens used: today's totals and per card. Missing in demo snapshots (screenshot tool) */
  usage?: TeamUsage;
}

/** Token counts: new input, output, cache reads and cache writes, as the CLIs report them. */
export interface Bucket {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
}

/** "opus" | "sonnet" | "haiku" | "fable", or the model's own name */
export interface ModelUse extends Bucket {
  model: string;
}

export interface MemberUse extends Bucket {
  agentId: string;
  name: string;
  models: ModelUse[];
}

/** a card's tokens so far (all days) */
export interface CardUse extends Bucket {
  taskId: string;
  models: ModelUse[];
}

/** "big": one turn re-sent a huge conversation (peakTokens); "rapid": many turns in a short time (turns) */
export interface UsageAlert {
  at: number;
  kind: "big" | "rapid";
  agentName: string;
  taskId: string | null;
  peakTokens: number | null;
  turns: number | null;
}

export interface TeamUsage {
  /** today, the whole team */
  today: Bucket;
  /** today, by model */
  models: ModelUse[];
  members: MemberUse[];
  cards: CardUse[];
  alerts: UsageAlert[];
}

/** Branches the team can be pointed at (not Prism's own work branches). */
export interface BranchList {
  /** the branch the team works on now */
  current: string;
  list: string[];
}

export interface FileStat {
  path: string;
  /** -1 for binary files */
  added: number;
  removed: number;
}

/** What merging a report's card would bring into the team's branch */
export interface MergeCheck {
  into: string | null;
  /** commits the team's branch doesn't have yet; 0 means nothing to merge */
  commits: number;
  files: number;
}

/** One card's outcome of 적용하기 */
export interface MergeOutcome {
  taskId: string;
  result: "merged" | "nothing" | "conflict" | "failed";
  message: string;
}

export interface GitChange {
  path: string;
  /** porcelain XY code, trimmed: "M", "A", "D", "??" … */
  code: string;
}

export interface AuthStatus {
  loggedIn: boolean;
  /** "claude.ai" = subscription; "console"/"api_key" = API billing; "none"; "missing" = no claude CLI */
  authMethod: string;
  email: string | null;
  orgName: string | null;
  subscriptionType: string | null;
  configDirectory: string | null;
}

export interface Account {
  id: string;
  provider: Provider;
  name: string;
  dir: string | null;
  active: boolean;
  status: AuthStatus;
}

/** team_start error when the active account isn't signed in ("LOGIN_REQUIRED:<provider>") */
export const LOGIN_REQUIRED = "LOGIN_REQUIRED";

export interface UsageWindow {
  id: string;
  label: string;
  /** 0–100 */
  usedPercent: number;
  /** ISO string or epoch seconds */
  resetsAt: string | number | null;
}

export interface Usage {
  provider: Provider;
  windows: UsageWindow[];
  plan: string | null;
  /** why there's nothing to show (not signed in …) */
  note: string | null;
  updatedAt: number;
  /** a passing failure: `windows` are the last ones fetched, as of `updatedAt` */
  stale?: boolean;
}

export interface ModelInfo {
  id: string;
  label: string;
  note: string;
  efforts: string[];
}

export interface TranscriptEntry {
  at: number;
  /** "in" message to the agent · "text" agent said · "tool" agent did · "done" turn result · "error" · "session" a new conversation began here (not shown) */
  kind: "in" | "text" | "tool" | "done" | "error" | "session";
  text: string;
}

export interface CliStatus {
  /** "git" | "node" | "claude" | "codex" | "agy" */
  name: string;
  label: string;
  installed: boolean;
  version: string | null;
  /** last background update result */
  note: string | null;
}

export interface Prefs {
  providers: Provider[];
  onboarded: boolean;
  /** teams clocked in when the app last closed (project ids) */
  lastTeams: string[];
  /** clock them back in when the app starts */
  autoResume: boolean;
  /** the app closed with teams at work: "update" (they come back regardless of autoResume) | "quit" */
  restart?: "update" | "quit" | null;
  /** ask before closing the window or quitting while members are at work */
  confirmQuit: boolean;
  /** desktop notification when a request starts waiting for the user */
  askAlert: boolean;
  /** desktop notification when work finishes, fails or gets stuck */
  workAlert: boolean;
  /** 안전한 일(읽기·빌드·내 브랜치 커밋)은 묻지 않고 허락 */
  autoAllowSafe: boolean;
  /** 츄르 잔액 (상점에서 쓰는 돈) */
  churu: number;
  /** 산 물건 id: "cat:<털색 id>" · "item:<이름>" (기본 ["cat:white"]) */
  owned: string[];
  /** 사용자가 고른 팀원 털색: "<프로젝트 id>:<직책>:<팀원 이름>" → 털색 id (없으면 자동 배정) */
  coats?: Record<string, string>;
  /** 지어 준 고양이 이름 (키는 coats와 같다) */
  catNames?: Record<string, string>;
  /** 고양이 강화 단계: 털색 id("grey" 등, "cat:" 없음) → 0~5. 없으면 0 */
  enhance?: Record<string, number>;
  /** Prism Slides only: the AI for 총괄·작업자 (null = each team's own) */
  slidesAi?: SlidesAi | null;
}

/** 토큰 말고 방금 받은 츄르 (Rust ChuruReward). streak는 출석일 때의 연속 일수 */
export interface ChuruReward {
  kind: "attend" | "card" | "pet" | "gift";
  amount: number;
  streak: number;
  /** 선물일 때만: 표시에 쓸 말과 안내 문구 (Rust Gift) */
  gift?: { id: string; amount: number; label: string; message: string } | null;
}

/** 고양이 뽑기 확률표 한 줄 (Rust gacha_info). tier는 흔함·레어·에픽·유니크·레전더리, percent는 소수 첫째 자리까지 */
export interface GachaCatInfo {
  id: string;
  tier: string;
  percent: number;
}

/** 고양이 뽑기 정보 (Rust gacha_info) */
export interface GachaInfo {
  price: number;
  cats: GachaCatInfo[];
}

/** 뽑기 1회 결과 (Rust gacha_pull). cat은 "cat:<털색 id>" */
/** 강화표 한 줄 (Rust enhance_info): 지금 단계 level에서 +1 할 때의 가격(츄르)과 성공·유지·하락(1단계)·초기화(+0)% */
export interface EnhanceStep {
  level: number;
  price: number;
  success: number;
  keep: number;
  drop: number;
  reset: number;
}

/** 고양이 강화 정보 (Rust enhance_info) */
export interface EnhanceInfo {
  maxLevel: number;
  steps: EnhanceStep[];
}

/** 강화 1회 결과 (Rust enhance_cat). coat는 털색 id, from·to는 강화 전후 단계, outcome은 성공·유지·하락·초기화, price는 낸 츄르 */
export interface Enhanced {
  coat: string;
  success: boolean;
  outcome: "success" | "keep" | "drop" | "reset";
  from: number;
  to: number;
  price: number;
  prefs: Prefs;
}

export interface GachaPulled {
  cat: string;
  isNew: boolean;
  prefs: Prefs;
}

/** desktop alerts, switched separately: a permission request | work finished, failed or stuck */
export type AlertKind = "ask" | "work";

/** Why an old Prism is (or would be) what shows up; see src-tauri/src/install.rs. */
export type InstallKind = "replaced" | "newerRunning" | "oldRunning" | "openInstalled" | "move";
export interface InstallIssue {
  kind: InstallKind;
  /** the version running in this window */
  version: string;
  other: string | null;
  /** where this app was opened from, when outside Applications */
  place: string | null;
}

/** The backend holds back a window close or quit: "window" (Cmd+W, the red button) | "quit" (Cmd+Q). */
export type QuitKind = "window" | "quit";
/** Sent when a close or quit would stop `working` members. */
export interface QuitAsk {
  kind: QuitKind;
  working: number;
}

export interface RemoteStatus {
  enabled: boolean;
  running: boolean;
  key: string;
  /** pairing link (tailnet HTTPS + key) once published */
  url: string | null;
  tailscale: { installed: boolean; running: boolean; dnsName: string | null };
  note: string | null;
}

/** One order sent to several teams at once ("묶음 지시"). `summary` appears once every team has finished. */
export interface Batch {
  id: string;
  text: string;
  sentAt: number;
  teams: { projectId: string; state: "run" | "done" | "failed" }[];
  summary?: string;
  finishedAt?: number;
}

export interface PtyState {
  done: boolean;
  code: number | null;
  /** last output of a finished program, with terminal escapes */
  tail: string;
}

export type PermStatus = { mac: boolean; screen: boolean; fullDisk: boolean | null };
export type FolderAccess = { id: "desktop" | "documents" | "downloads"; ok: boolean };
export type PermPane = "full_disk" | "files" | "screen" | "notifications";

export const api = {
  remoteStatus: () => call<RemoteStatus>("remote_status"),
  setRemote: (on: boolean) => call<RemoteStatus>("remote_set", { on }),
  remoteNewKey: () => call<RemoteStatus>("remote_new_key"),
  prefs: () => call<Prefs>("prefs_get"),
  setAutoResume: (on: boolean) => call<Prefs>("prefs_set_auto_resume", { on }),
  /** the work mode the desktop app keeps ("default" | "pptx"); the screen also remembers it in localStorage */
  setWorkMode: (mode: string) => call<void>("set_work_mode", { mode }),
  getWorkMode: () => call<string | null>("get_work_mode"),
  /** desktop only: write bytes to a path the person picked in the save dialog */
  /** this computer's Korean fonts (regular · bold) for the DeckCraft engine, which has none of its own */
  koreanFonts: () => call<{ name: string; b64: string }[]>("korean_fonts"),
  writeFileBytes: (path: string, b64: string) => call<void>("file_write_bytes", { path, b64 }),
  setConfirmQuit: (on: boolean) => call<Prefs>("prefs_set_confirm_quit", { on }),
  setAlert: (kind: AlertKind, on: boolean) => call<Prefs>("prefs_set_alert", { kind, on }),
  /** desktop only: a clickable notification about a team (skipped when that kind is off, or when `watching` and the window is in front) */
  teamAlert: (projectId: string, kind: AlertKind, title: string, body: string, watching: boolean) => call<void>("team_alert", { projectId, kind, title, body, watching }),
  /** desktop only: the user clicked such a notification */
  onAlertOpen: (fn: (projectId: string) => void): Promise<UnlistenFn> => on<string>("alert-open", fn),
  setAutoAllowSafe: (on: boolean) => call<Prefs>("prefs_set_auto_allow_safe", { on }),
  /** Prism Slides only: the AI for 총괄·작업자 (null = each team keeps its own) */
  setSlidesAi: (ai: SlidesAi | null) => call<Prefs>("prefs_set_slides_ai", { ai }),
  /** let the held-back window close (or quit) go through after the user pressed 끄기 */
  quitConfirm: (kind: QuitKind) => call<void>("app_quit_confirm", { kind }),
  installCheck: () => call<InstallIssue | null>("install_check"),
  /** desktop (macOS): which privacy permissions Prism has, checked without asking */
  permStatus: () => call<PermStatus>("perm_status"),
  /** open Desktop / Documents / Downloads once, so macOS asks now instead of in the middle of work */
  permAskFolders: () => call<FolderAccess[]>("perm_ask_folders"),
  /** ask for screen recording; true when allowed */
  permAskScreen: () => call<boolean>("perm_ask_screen"),
  /** send a test notification (macOS asks to allow notifications the first time) */
  permAskNotify: () => call<void>("perm_ask_notify"),
  /** open a System Settings privacy pane */
  permOpenSettings: (pane: PermPane) => call<void>("perm_open_settings", { pane }),
  installFix: (kind: InstallKind) => call<void>("install_fix", { kind }),
  clearRestart: () => call<Prefs>("prefs_clear_restart"),
  /** save every team and member's session (marked "restarted") right before the app restarts itself */
  prepareRestart: (reason: "update" | "quit" = "update") => call<void>("app_prepare_restart", { reason }),
  setPrefs: (providers: Provider[], onboarded: boolean) => call<Prefs>("prefs_set", { providers, onboarded }),
  /** buy a shop item (소품 only; the price is Rust's): returns the updated prefs, or rejects with a plain Korean reason */
  buyItem: (id: string) => call<Prefs>("shop_buy", { id }),
  /** 팀원 털색 고르기 (coat null = 자동으로 되돌리기). 가진 털색이 아니면 Korean reason으로 reject */
  setCoat: (member: string, coat: string | null) => call<Prefs>("prefs_set_coat", { member, coat }),
  /** 고양이 이름 짓기 (name null = 원래 이름으로). 빈 이름·12자 넘는 이름은 Korean reason으로 reject */
  setCatName: (member: string, name: string | null) => call<Prefs>("prefs_set_cat_name", { member, name }),
  /** 고양이 뽑기 가격과 고양이별 등급·확률 (화면 확률표) */
  gachaInfo: () => call<GachaInfo>("gacha_info"),
  /** 고양이 뽑기 1회: 결과와 새 prefs. 잔액 부족·다 모음이면 Korean reason으로 reject (차감 없음) */
  gachaPull: () => call<GachaPulled>("gacha_pull"),
  /** 고양이 강화표 (최고 단계·단계별 가격·성공%) */
  enhanceInfo: () => call<EnhanceInfo>("enhance_info"),
  /** 고양이 강화 1회 (coat = 털색 id, 예 "grey"). 없는 고양이·최고 단계·츄르 부족이면 Korean reason으로 reject (차감 없음) */
  enhanceCat: (coat: string) => call<Enhanced>("enhance_cat", { coat }),
  onPrefs: (fn: (p: Prefs) => void): Promise<UnlistenFn> => on<Prefs>("prefs", fn),
  /** 그날 첫 접속 보상 (이미 받았으면 null) */
  rewardAttend: () => call<ChuruReward | null>("reward_attend"),
  /** 이 버전의 업데이트 보상 (받은 적 있으면 null) */
  rewardGift: () => call<ChuruReward | null>("reward_gift"),
  /** 고양이 쓰다듬기·들어 올리기 보상 (오늘 상한을 넘었으면 null) */
  rewardPet: () => call<ChuruReward | null>("reward_pet"),
  /** 작업 카드가 완료돼 츄르를 받았다 (출석·고양이 보상은 위 명령의 응답으로 온다) */
  onChuruReward: (fn: (r: ChuruReward) => void): Promise<UnlistenFn> => on<ChuruReward>("churu-reward", fn),

  // agent CLIs
  cliStatus: () => call<CliStatus[]>("cli_status"),
  cliAutoUpdate: () => call<boolean>("cli_auto_update"),
  setCliAutoUpdate: (on: boolean) => call<void>("cli_set_auto_update", { on }),
  cliInstall: (name: string, cols: number, rows: number) => call<number>("cli_install", { name, cols, rows }),
  cliUpdateNow: () => call<CliStatus[]>("cli_update_now"),
  onCliStatus: (fn: (s: CliStatus[]) => void): Promise<UnlistenFn> => on<CliStatus[]>("cli://status", fn),

  // accounts
  accounts: () => call<Account[]>("accounts_list"),
  addAccount: (provider: Provider, name: string) => call<string>("account_add", { provider, name }),
  removeAccount: (id: string) => call<void>("account_remove", { id }),
  setActiveAccount: (id: string) => call<void>("account_set_active", { id }),
  loginAccount: (id: string, cols: number, rows: number) => call<number>("account_login", { id, cols, rows }),
  /** types the code a sign-in page shows ("paste this code into the application") into sign-in program `id` */
  loginSendCode: (id: number, code: string) => call<void>("login_send_code", { id, code }),
  logoutAccount: (id: string) => call<void>("account_logout", { id }),
  /** how a program is doing; still answers after it ended (null: unknown id) */
  ptyState: (id: number) => call<PtyState | null>("pty_state", { id }),

  usage: () => call<Usage[]>("usage_get"),
  refreshUsage: () => call<void>("usage_refresh"),
  onUsage: (fn: (u: Usage[]) => void): Promise<UnlistenFn> => on<Usage[]>("usage://update", fn),
  models: (provider: Provider, home?: string | null) => call<ModelInfo[]>("models_list", { provider, home: home ?? null }),
  attachFiles: (projectId: string, paths: string[]) => call<string[]>("attach_files", { projectId, paths }),
  /** Attach a file/Blob: remote uploads raw bytes; desktop passes bytes to the app. */
  attachBlob: async (projectId: string, name: string, blob: Blob) =>
    isRemote
      ? uploadFile(projectId, name, blob)
      : call<string>("attach_bytes", { projectId, name, data: Array.from(new Uint8Array(await blob.arrayBuffer())) }),

  // projects
  projects: () => call<Project[]>("projects_list"),
  workspaceRoot: () => call<string>("workspace_root"),
  setWorkspaceRoot: (path: string) => call<Project[]>("workspace_set_root", { path }),
  createProject: (name: string) => call<Project>("project_create", { name }),
  /** a folder from anywhere on this Mac becomes a project (nothing in it changes) */
  importProject: (path: string) => call<Project>("project_import", { path }),
  /** take a brought-in folder off the list; the folder stays as it is */
  forgetProject: (id: string) => call<void>("project_forget", { id }),
  // Prism Slides 작업 폴더 (첫 화면과 파일 탭)
  recentFolders: () => call<RecentFolder[]>("folder_recent_list"),
  touchRecentFolder: (path: string) => call<RecentFolder[]>("folder_recent_touch", { path }),
  forgetRecentFolder: (path: string) => call<RecentFolder[]>("folder_recent_forget", { path }),
  folderDocs: (path: string) => call<FolderDoc[]>("folder_docs_list", { path }),
  touchProject: (id: string) => call<Project>("project_touch", { id }),
  setTeam: (id: string, team: TeamConfig) => call<Project>("project_set_team", { id, team }),
  setPreset: (id: string, preset: PresetName) => call<Project>("project_set_preset", { id, preset }),
  /** notes for every AI: one shared by all teams, and one per project */
  knowledge: () => call<string>("knowledge_get"),
  setKnowledge: (text: string) => call<void>("knowledge_set", { text }),
  setProjectKnowledge: (id: string, text: string) => call<Project>("project_set_knowledge", { id, text }),
  worktrees: (path: string) => call<WorktreeInfo[]>("worktrees_list", { path }),
  gitChanges: (cwd: string) => call<GitChange[]>("git_changes", { cwd }),
  gitDiff: (cwd: string, path: string) => call<string>("git_diff", { cwd, path }),

  // team
  startTeam: (projectId: string, cwd?: string) => call<TeamSnapshot>("team_start", { projectId, cwd: cwd ?? null }),
  stopTeam: (projectId: string) => call<void>("team_stop", { projectId }),
  getTeam: (projectId: string) => call<TeamSnapshot | null>("team_get", { projectId }),
  sendToLead: (projectId: string, text: string) => call<void>("lead_send", { projectId, text: SLIDES ? withViewedFile(projectId, text) : text }),
  /** '/팀장'·'/작업자' (T-293): a new card for a 팀장 or 작업자, as the 총괄 would make it; returns its line ("T-12 …") */
  delegateCard: (projectId: string, to: "manager" | "worker", title: string, goal: string) => call<string>("lead_delegate", { projectId, to, title, goal }),
  /** takes back a message still waiting in the 총괄's line (not yet sent to it) */
  cancelToLead: (projectId: string, msgId: number) => call<void>("lead_cancel", { projectId, msgId }),
  /** a message for the PPTX tab's AI (its own conversation, not the 총괄's); it starts or comes back as needed */
  sendToDeck: (projectId: string, text: string) => call<void>("deck_send", { projectId, text }),
  /** end the 총괄's conversation and start a fresh one: it writes a hand-over memo first (cards and workers stay) */
  renewLead: (projectId: string) => call<void>("lead_renew", { projectId }),
  /** a file in the 총괄 folder (path relative to it): raw bytes (base64) + stamp */
  leadFileBytes: (projectId: string, path: string) => call<{ b64: string; stamp: string }>("lead_file_bytes", { projectId, path }),
  /** "mtimeNs:size" | "git:<sha>" | "missing" (the 총괄 folder's file) */
  /** writes a file into the 총괄's work folder; returns its new stamp */
  leadFileSave: (projectId: string, path: string, b64: string) => call<string>("lead_file_save", { projectId, path, b64 }),
  leadFileStamp: (projectId: string, path: string) => call<string>("lead_file_stamp", { projectId, path }),
  /** kept earlier versions of the 총괄 folder's 발표자료.pptx (saved automatically on every settled change, up to 20 per side), newest first */
  deckHistory: (projectId: string) => call<DeckHistory>("deck_history_list", { projectId }),
  /** 한 단계 전으로: the deck becomes back[0]; the deck as it was goes to forward. Fails with a plain message when there is nothing to go back to */
  deckUndo: (projectId: string) => call<DeckHistory>("deck_undo", { projectId }),
  /** 다시 앞으로: undoes a deckUndo (the deck becomes forward[0]). A new change after an undo moves forward into back */
  deckRedo: (projectId: string) => call<DeckHistory>("deck_redo", { projectId }),
  /** the 총괄's unsaved-edit copy of the deck (.prism/deck-draft.pptx), written before each save */
  deckDraftSave: (projectId: string, b64: string) => call<void>("deck_draft_save", { projectId, b64 }),
  /** the leftover draft as base64, or null when none is left (a save never finished) */
  deckDraftLoad: (projectId: string) => call<string | null>("deck_draft_load", { projectId }),
  deckDraftClear: (projectId: string) => call<void>("deck_draft_clear", { projectId }),
  /** starts watching a file in the 총괄 folder; reports `lead-file://changed` after each settled write.
   *  Rejects when the OS can't watch it: fall back to polling `leadFileStamp`. Each call needs an `leadFileUnwatch`. */
  leadFileWatch: (projectId: string, path: string) => call<void>("lead_file_watch", { projectId, path }),
  /** releases one `leadFileWatch`; the watch stops after the last release */
  leadFileUnwatch: (projectId: string, path: string) => call<void>("lead_file_unwatch", { projectId, path }),
  /** a 총괄 folder file settled after a change; `stamp` is the same format as `leadFileStamp` ("missing" when gone) */
  onLeadFileChanged: (fn: (e: LeadFileChanged) => void): Promise<UnlistenFn> => on<LeadFileChanged>("lead-file://changed", fn),
  /** the AI changed its open deck (before saving): a live copy is ready (src/slides/liveDeck.ts) */
  onDeckLive: (fn: (e: DeckLiveEvent) => void): Promise<UnlistenFn> => on<DeckLiveEvent>("deck-live://update", fn),
  /** that member's last live copy, base64 */
  deckLiveRead: (projectId: string, agentId: string) => call<string>("deck_live_read", { projectId, agentId }),
  /** one order to several teams: the batch keeps track of them and makes a summary when all are done */
  batchCreate: (projectIds: string[], text: string) => call<Batch>("batch_create", { projectIds, text }),
  batchList: () => call<Batch[]>("batch_list"),
  onBatch: (fn: (b: Batch) => void): Promise<UnlistenFn> => on<Batch>("batch-update", fn),
  /** more work for whoever did `taskId`, with their context intact */
  followUp: (projectId: string, taskId: string, text: string) => call<void>("task_follow_up", { projectId, taskId, text }),
  teamBranches: (projectId: string) => call<BranchList>("team_branches", { projectId }),
  /** put the team on another branch (`create`: a new one, cut from where the team started) */
  setTeamBranch: (projectId: string, branch: string, create: boolean) => call<void>("team_set_branch", { projectId, branch, create }),
  /** what merging this report's card would bring in (commits, files) */
  taskMergeCheck: (projectId: string, taskId: string) => call<MergeCheck>("task_merge_check", { projectId, taskId }),
  /** 적용하기: each card's branch goes into the team's branch; a conflict is taken back and handed to the 총괄 */
  taskMerge: (projectId: string, taskIds: string[]) => call<MergeOutcome[]>("task_merge", { projectId, taskIds }),
  /** 되돌리기 on work the user applied */
  taskUndo: (projectId: string, taskId: string) => call<void>("task_undo", { projectId, taskId }),
  /** 완료 on a report with nothing to merge */
  taskComplete: (projectId: string, taskId: string) => call<void>("task_complete", { projectId, taskId }),
  /** disk used by the work folders and the shared build folder, and what the cleanup would remove */
  teamStorage: (projectId: string) => call<StorageInfo>("team_storage", { projectId }),
  /** delete the work folders that are merged (or unmerged and finished over a week ago); branches stay */
  teamCleanup: (projectId: string) => call<CleanupReport>("team_cleanup", { projectId }),
  answerEscalation: (projectId: string, msgId: number, answer: string) =>
    call<void>("escalation_answer", { projectId, msgId, answer }),
  answerPermission: (projectId: string, msgId: number, answer: "allow" | "always" | "deny") =>
    call<void>("permission_answer", { projectId, msgId, answer }),
  taskFiles: (projectId: string, taskId: string) => call<FileStat[]>("task_files", { projectId, taskId }),
  /** one card whole (a card the snapshot sent light) */
  taskDetail: (projectId: string, taskId: string) => call<Task | null>("task_detail", { projectId, taskId }),
  taskDiff: (projectId: string, taskId: string, path: string) => call<string>("task_diff", { projectId, taskId, path }),
  taskFile: (projectId: string, taskId: string, path: string) => call<string>("task_file", { projectId, taskId, path }),
  /** raw bytes (base64) + stamp; the work copy's version if it exists, else the branch's */
  taskFileBytes: (projectId: string, taskId: string, path: string) =>
    call<{ b64: string; stamp: string }>("task_file_bytes", { projectId, taskId, path }),
  /** desktop app only: the separate window that shows a card's captures large. `query`: its page's address tail */
  shotsOpen: (projectId: string, taskId: string, query: string, title: string) =>
    call<void>("shots_open", { projectId, taskId, query, title }),
  /** "mtimeNs:size" | "git:<sha>" | "missing" */
  taskFileStamp: (projectId: string, taskId: string, path: string) => call<string>("task_file_stamp", { projectId, taskId, path }),
  /** writes into the task's work copy; returns the new stamp */
  taskFileSave: (projectId: string, taskId: string, path: string, b64: string) =>
    call<string>("task_file_save", { projectId, taskId, path, b64 }),
  /** files in the task's work copy (uncommitted too) whose name ends with one of `exts` (".figcraft", ".pptx"); paths relative to the copy */
  taskEngineFiles: (projectId: string, taskId: string, exts: string[]) =>
    call<{ path: string; size: number }[]>("task_engine_files", { projectId, taskId, exts }),
  messageAgent: (projectId: string, agentId: string, text: string) =>
    call<void>("agent_message", { projectId, agentId, text }),
  setAgentModel: (projectId: string, agentId: string, model: string) =>
    call<void>("agent_set_model", { projectId, agentId, model }),
  killAgent: (projectId: string, agentId: string) => call<void>("agent_kill", { projectId, agentId }),
  pauseAgent: (projectId: string, agentId: string) => call<void>("agent_pause", { projectId, agentId }),
  resumeAgent: (projectId: string, agentId: string) => call<void>("agent_resume", { projectId, agentId }),
  /** a broken member starts again on the same card */
  restartAgent: (projectId: string, agentId: string) => call<void>("agent_restart", { projectId, agentId }),

  transcript: (projectId: string, agentId: string) => call<TranscriptEntry[]>("agent_transcript", { projectId, agentId }),
  onEntry: (fn: (e: { projectId: string; agentId: string; entry: TranscriptEntry }) => void): Promise<UnlistenFn> =>
    on<{ projectId: string; agentId: string; entry: TranscriptEntry }>("agent://entry", fn),
  onSnapshot: (fn: (s: TeamSnapshot) => void): Promise<UnlistenFn> =>
    on<TeamSnapshot>("team://snapshot", fn),
  /** a member's engine tool call starting or ending: the PPTX canvas moves its cursor there */
  onEngineCursor: (fn: (e: EngineCursorEvent) => void): Promise<UnlistenFn> => on<EngineCursorEvent>("engine://cursor", fn),
};

/** `engine://cursor`: a member started (or finished) an engine tool call */
export interface EngineCursorEvent {
  projectId: string;
  agentId: string;
  name: string;
  call: EngineCall;
  toolId?: string | null;
  at: number;
  phase: "start" | "end";
}

// ── terminals ─────────────────────────────────────────

function toBytes(msg: ArrayBuffer | number[]): Uint8Array {
  return msg instanceof ArrayBuffer ? new Uint8Array(msg) : Uint8Array.from(msg);
}

export const pty = {
  spawnShell: (cols: number, rows: number, cwd?: string) =>
    invoke<number>("pty_spawn_shell", { cwd: cwd ?? null, cols, rows }),
  /** Replays scrollback, then streams live output. Returns a detach function. */
  async attach(id: number, onData: (bytes: Uint8Array) => void): Promise<() => void> {
    const ch = new Channel<ArrayBuffer | number[]>();
    ch.onmessage = (m) => onData(toBytes(m));
    const sub = await invoke<number>("pty_attach", { id, onData: ch });
    return () => void invoke("pty_detach", { id, sub });
  },
  write: (id: number, data: string) => invoke<void>("pty_write", { id, data }),
  resize: (id: number, cols: number, rows: number) => invoke<void>("pty_resize", { id, cols, rows }),
  kill: (id: number) => invoke<void>("pty_kill", { id }),
};

// ── dashboard (대시보드 탭) ─────────────────────────────
// 백엔드(src-tauri) 계약 그대로. 웹은 Tauri 자식 웹뷰라 칸 위치를 web_bounds로 계속 알려 준다.

export type WidgetKind = "web" | "sheet" | "slack";

/** AI가 바꾼 결과 한 장: 표 · 요약 · 막대/선 그래프 중 하나 */
export interface AiView {
  type: "table" | "summary" | "chart";
  title: string;
  columns?: string[];
  rows?: (string | number | null)[][];
  text?: string;
  chart?: {
    kind: "bar" | "line";
    labels: string[];
    series: { name: string; values: number[] }[];
  };
}

export interface Widget {
  id: string;
  kind: WidgetKind;
  title: string;
  /** 12열 격자 칸 위치와 크기 (x·w는 열, y·h는 줄) */
  x: number;
  y: number;
  w: number;
  h: number;
  /** 연결 설정 (web: url · sheet: path · slack: channelId, channelName) */
  config: Record<string, string>;
  view?: { prompt: string; result?: AiView; showOriginal: boolean };
}

/** 대시보드 설계도 (src/components/dashboard/blueprint.ts 와 같은 모양) */
export interface Dashboard {
  version: 1;
  widgets: Widget[];
}

export interface SheetData {
  headers: string[];
  rows: (string | number | boolean | null)[][];
  sheetName: string;
  truncated: boolean;
}

export interface SlackStatus {
  connected: boolean;
  team: string | null;
}

/** [슬랙으로 연결] 버튼 설정. clientId가 없으면 아직 슬랙 앱이 정해지지 않은 것 */
export interface SlackOAuthConfig {
  clientId: string | null;
  /** 사용자가 직접 넣은 값이면 true */
  custom: boolean;
}

export interface SlackChannel {
  id: string;
  name: string;
  isPrivate: boolean;
}

export interface SlackMessage {
  ts: string;
  user: string;
  userName: string;
  text: string;
  time: string;
}

export const dashboardApi = {
  load: () => call<Dashboard>("dashboard_load"),
  save: (dashboard: Dashboard) => call<void>("dashboard_save", { dashboard }),

  // web: 메인 창 기준 논리 px
  webOpen: (widgetId: string, url: string, x: number, y: number, w: number, h: number) =>
    call<void>("web_open", { widgetId, url, x, y, w, h }),
  webBounds: (widgetId: string, x: number, y: number, w: number, h: number) =>
    call<void>("web_bounds", { widgetId, x, y, w, h }),
  webShow: (widgetId: string) => call<void>("web_show", { widgetId }),
  webHide: (widgetId: string) => call<void>("web_hide", { widgetId }),
  webReload: (widgetId: string) => call<void>("web_reload", { widgetId }),
  webClose: (widgetId: string) => call<void>("web_close", { widgetId }),
  webHideAll: () => call<void>("web_hide_all"),
  webText: (widgetId: string) => call<string>("web_text", { widgetId }),

  // sheet: 바뀌면 "dashboard://sheet-changed" 이벤트로 알려 준다
  sheetRead: (path: string) => call<SheetData>("sheet_read", { path }),
  sheetWatch: (widgetId: string, path: string) => call<void>("sheet_watch", { widgetId, path }),
  sheetUnwatch: (widgetId: string) => call<void>("sheet_unwatch", { widgetId }),
  onSheetChanged: (fn: (p: { widgetId: string; path: string }) => void): Promise<UnlistenFn> =>
    on<{ widgetId: string; path: string }>("dashboard://sheet-changed", fn),

  // slack: 토큰은 백엔드에만 머문다 (프론트 상태·저장소에 넣지 않는다). 읽기 전용.
  slackOAuthConfig: () => call<SlackOAuthConfig>("slack_oauth_config"),
  slackClientIdSet: (clientId: string) => call<SlackOAuthConfig>("slack_client_id_set", { clientId }),
  /** 브라우저에서 허용할 때까지 끝나지 않는다 */
  slackOAuthConnect: () => call<{ team: string; user: string }>("slack_oauth_connect"),
  slackOAuthReopen: () => call<void>("slack_oauth_reopen"),
  slackOAuthCancel: () => call<void>("slack_oauth_cancel"),
  slackTokenSet: (token: string) => call<{ team: string; user: string }>("slack_token_set", { token }),
  slackTokenStatus: () => call<SlackStatus>("slack_token_status"),
  slackTokenClear: () => call<void>("slack_token_clear"),
  slackChannels: () => call<SlackChannel[]>("slack_channels"),
  slackHistory: (channelId: string, limit: number) => call<SlackMessage[]>("slack_history", { channelId, limit }),

  aiTransform: (prompt: string, data: string, source: WidgetKind) => call<AiView>("ai_transform", { prompt, data, source }),
  /** 말로 설명한 대시보드 → 설계도 초안 (검사는 화면에서 한다) */
  aiDashboardDraft: (description: string) => call<unknown>("ai_dashboard_draft", { description }),
};
